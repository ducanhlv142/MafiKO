import { createLedgerView } from "../domain/finance/ledger-view.js";
import { uiIcon } from "../presentation/shared/ui-icons.js";
import { currentLanguage } from "../presentation/shared/localization.js";
import { minorToDecimalString } from "../domain/finance/money.js";
import { formatDisplayMoney as formatMoney } from "../presentation/shared/localization.js";
import { parseMoneyInput } from "../presentation/shared/money-input.js";
import type { Account } from "../domain/finance/account";
import { openDatabase } from "./database.js";
import { createBackup } from "./backup.js";
import type { FinanceBackup } from "./backup";
import { parseBackupWithMetadata, restoreBackup } from "./restore.js";
import { createLedgerCsv } from "./export-csv.js";
import { prepareCsvImport } from "./import-csv.js";
import { analyzeCsvIdentity } from "./csv-identity.js";
import { commitCsvImport } from "./commit-csv.js";
import type { ImportRow } from "./import-csv";
import { createExcelWorkbook } from "./export-excel.js";
import { prepareExcelImport } from "./import-excel.js";
import { commitExcelImport } from "./commit-excel.js";
import type { ExcelImportRow } from "./import-excel";
import {
  populateCurrencySelect,
} from "../presentation/shared/currency-select.js";
import { isValidAccount } from
  "../domain/finance/account.js";
import {
  isValidCurrency,
} from "../domain/finance/currency.js";
import { FinanceService } from
  "../application/services/finance-service.js";

import { IndexedDbFinanceRepository } from
  "../infrastructure/indexeddb/finance-repository.js";

const form = document.querySelector<HTMLFormElement>("#account-form")!;
const dateInput = document.querySelector<HTMLInputElement>("#opening-date")!;
const saveButton = document.querySelector<HTMLButtonElement>("#save")!;
const status = document.querySelector<HTMLParagraphElement>("#status")!;
const list = document.querySelector<HTMLUListElement>("#accounts")!;

function today(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

let accountsRenderVersion = 0;

async function showAccounts(
  finance: FinanceService
): Promise<void> {

  const version =
    ++accountsRenderVersion;

  try {

    const snapshot = await finance.getFinanceSnapshot();
    const accounts = snapshot.accounts;
    const view = createLedgerView(snapshot);

    if (
      version !== accountsRenderVersion
    ) {
      return;
    }

    list.replaceChildren();

    const english=currentLanguage()==="en";
    const labels=english?{cash:"Cash",bank:"Bank",e_wallet:"E-wallet",credit_card:"Credit card"}:{cash:"Tiền mặt",bank:"Ngân hàng",e_wallet:"Ví điện tử",credit_card:"Thẻ tín dụng"};
    for (const account of accounts) {
      const item=document.createElement("li");item.className="wallet-card";item.dataset.kind=account.kind;
      const header=document.createElement("div");header.className="wallet-heading";
      const symbol=document.createElement("span");symbol.className="wallet-icon";symbol.append(uiIcon(account.kind==="bank"?"loan":account.kind==="credit_card"?"adjust":"wallet"));
      const title=document.createElement("div"),name=document.createElement("strong"),kind=document.createElement("small");
      name.textContent=account.name;kind.textContent=labels[account.kind]+" · "+account.currency;title.append(name,kind);header.append(symbol,title);
      const label=document.createElement("small");label.textContent=account.kind==="credit_card"?(english?"Recorded debt":"Dư nợ theo sổ"):(english?"Recorded balance":"Số dư theo sổ");
      const amount=document.createElement("strong");amount.className="wallet-value";amount.textContent=formatMoney(view.getAccountBalance(account.id),account.currency);
      const opening=document.createElement("small");opening.textContent=(english?"Opening: ":"Đầu kỳ: ")+formatMoney(account.openingBalanceMinor,account.currency)+" · "+account.openingBalanceDate;
      item.append(header,label,amount,opening);list.append(item);
    }
    if(!accounts.length){
      const empty=document.createElement("li");empty.className="workspace-empty";empty.append(uiIcon("wallet"),document.createTextNode(english?"No accounts yet. Create your first account.":"Chưa có tài khoản. Hãy thêm tài khoản đầu tiên."));list.append(empty);
    }

  } catch {

    if (
      version === accountsRenderVersion
    ) {
      status.textContent =
        "Không đọc được danh sách tài khoản.";
    }
  }
}

async function start() {
  const db = await openDatabase();
  const finance = new FinanceService(
    new IndexedDbFinanceRepository(db)
  );
  const currencySelect =
    form.querySelector<HTMLSelectElement>(
      'select[name="currency"]'
    )!;

  populateCurrencySelect(currencySelect);

  currencySelect.onchange = () => {
    form.querySelector<HTMLInputElement>('[name="balance"]')!.value = "0";
  };
  const exportButton = document.querySelector<HTMLButtonElement>("#export-backup")!;
  const backupStatus = document.querySelector<HTMLElement>("#backup-status")!;

  exportButton.disabled = false;

  exportButton.onclick = async () => {
    exportButton.disabled = true;

    try {
      const backup = await createBackup(db);
      const json = JSON.stringify(backup, null, 2);
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);

      const link = document.createElement("a");
      link.href = url;
      link.download = `mafiko-${backup.exportedAt.replace(/[:.]/g, "-")}.json`;
      link.click();

      window.setTimeout(() => URL.revokeObjectURL(url), 1000);

      backupStatus.textContent =
        `Đã tạo bản sao gồm ` +
        `${backup.accounts.length} tài khoản, ` +
        `${backup.transactions.length} giao dịch, ` +
        `${backup.transfers.length} lần chuyển, ` +
        `${backup.budgets.length} ngân sách, ` +
        `${backup.loans.length} khoản vay, ` +
        `${backup.loanPayments.length} lần thanh toán, ` +
        `${backup.savingsPlans.length} sổ tiết kiệm và ` +
        `${backup.savingsMovements.length} biến động tiết kiệm.`;
    } catch (error) {
      backupStatus.textContent =
        error instanceof Error ? error.message : "Tạo bản sao lưu thất bại.";
    } finally {
      exportButton.disabled = false;
    }
  };

  const csvButton =
    document.querySelector<HTMLButtonElement>("#export-csv")!;

  const csvStatus =
    document.querySelector<HTMLElement>("#csv-status")!;

  csvButton.disabled = false;

  csvButton.onclick = async () => {
    csvButton.disabled = true;
    csvStatus.textContent = "Đang tạo file CSV...";

    try {
      const backup = await createBackup(db);
      const csv = createLedgerCsv(backup);

      const blob = new Blob([csv], {
        type: "text/csv;charset=utf-8",
      });

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.href = url;
      link.download =
        `mafiko-ledger-${backup.exportedAt.replace(/[:.]/g, "-")}.csv`;

      link.click();

      window.setTimeout(() => URL.revokeObjectURL(url), 1000);

      csvStatus.textContent =
        `Đã tạo CSV gồm ${backup.transactions.length} giao dịch thu/chi và ` +
        `${backup.transfers.length} lần chuyển tiền.`;

    } catch (error) {
      csvStatus.textContent =
        error instanceof Error
          ? error.message
          : "Xuất CSV thất bại.";
    } finally {
      csvButton.disabled = false;
    }
  };

  const excelButton =
    document.querySelector<HTMLButtonElement>("#export-excel")!;

  const excelStatus =
    document.querySelector<HTMLElement>("#excel-status")!;

  excelButton.disabled = false;

  excelButton.onclick = async () => {
    excelButton.disabled = true;
    excelStatus.textContent = "Đang tạo Excel...";

    try {
      const backup = await createBackup(db);
      const blob = await createExcelWorkbook(backup);

      const url = URL.createObjectURL(blob);

      const link = document.createElement("a");
      link.href = url;

      link.download =
        `mafiko-${backup.exportedAt.replace(/[:.]/g, "-")}.xlsx`;

      link.click();

      window.setTimeout(
        () => URL.revokeObjectURL(url),
        1000
      );

      excelStatus.textContent = "Đã xuất file Excel.";

    } catch (error) {
      excelStatus.textContent =
        error instanceof Error
          ? error.message
          : "Xuất Excel thất bại.";

    } finally {
      excelButton.disabled = false;
    }
  };

  const excelFile =
    document.querySelector<HTMLInputElement>("#excel-file")!;

  const excelImportStatus =
    document.querySelector<HTMLElement>("#excel-import-status")!;

  const excelPreview =
    document.querySelector<HTMLTableElement>("#excel-preview")!;

  const excelPreviewBody = excelPreview.tBodies[0];

  const importExcelButton =
    document.querySelector<HTMLButtonElement>("#import-excel")!;

  let excelReadVersion = 0;
  let pendingExcel: {
    backup: FinanceBackup;
    rows: ExcelImportRow[];
  } | null = null;

  excelFile.onchange = async () => {
    const version = ++excelReadVersion;
    pendingExcel = null;
    const file = excelFile.files?.[0];

    excelPreview.hidden = true;
    excelPreviewBody.replaceChildren();
    importExcelButton.disabled = true;
    excelImportStatus.textContent = "";

    if (!file) return;

    try {
      excelImportStatus.textContent =
        "Đang kiểm tra file Excel...";

      const buffer = await file.arrayBuffer();
      const backup = await createBackup(db);

      const result = await prepareExcelImport(
        buffer,
        backup
      );

      if (version !== excelReadVersion) return;

      const accounts = new Map(
        backup.accounts.map(a => [a.id, a])
      );

      for (const row of result.rows) {
        const tr = excelPreviewBody.insertRow();

        const t = row.data;

        const kind = row.type === "transfer"
          ? "Chuyển tiền"
          : row.data.refundOfId ? "Hoàn tiền" : row.data.kind === "income" ? "Thu" : "Chi";

        const currency = row.type === "transfer"
          ? row.data.currency
          : accounts.get(row.data.accountId)!.currency;

        const conflict =
          result.conflicts.get(row.rowNumber);

        const duplicate =
          result.duplicates.get(row.rowNumber);

        const statusText =
          conflict ?? duplicate ?? "Giao dịch mới";

        const values = [
          row.location,
          t.date,
          kind,
          formatMoney(t.amountMinor, currency),
          t.note,
          statusText,
        ];

        for (const value of values) {
          tr.insertCell().textContent = value;
        }

        tr.cells[5].style.color = conflict
          ? "var(--negative)"
          : duplicate
            ? "var(--warning)"
            : "var(--positive)";
      }

      excelPreview.hidden = result.rows.length === 0;
      if (
        result.conflicts.size === 0 &&
        result.newRows.length > 0
      ) {
        pendingExcel = {
          backup,
          rows: result.newRows,
        };

        importExcelButton.disabled = false;
      }

      excelImportStatus.textContent =
        `${file.name} · ` +
        `${result.rows.length} giao dịch · ` +
        `${result.newRows.length} giao dịch mới · ` +
        `${result.duplicates.size} trùng hoặc nghi trùng · ` +
        `${result.conflicts.size} xung đột.`;

    } catch (error) {
      if (version !== excelReadVersion) return;

      excelImportStatus.textContent =
        error instanceof Error
          ? error.message
          : "Không đọc được Excel.";
    }
  };

  importExcelButton.onclick = async () => {
    const pending = pendingExcel;

    if (!pending) return;

    const confirmed = window.confirm(
      `Xác nhận nhập ${pending.rows.length} giao dịch từ Excel?`
    );

    if (!confirmed) return;

    pendingExcel = null;

    importExcelButton.disabled = true;
    excelFile.disabled = true;

    excelImportStatus.textContent = "Đang nhập Excel...";

    try {
      const imported = await commitExcelImport(
        db,
        pending.backup,
        pending.rows
      );

      excelImportStatus.textContent =
        `Đã nhập thành công ${imported} giao dịch từ Excel.`;

    } catch (error) {
      excelImportStatus.textContent =
        error instanceof Error
          ? error.message
          : "Nhập Excel thất bại.";

    } finally {
      excelFile.value = "";
      excelFile.disabled = false;

      excelPreview.hidden = true;
      excelPreviewBody.replaceChildren();
    }
  };

  const csvFile =
    document.querySelector<HTMLInputElement>("#csv-file")!;

  const csvImportStatus =
    document.querySelector<HTMLElement>("#csv-import-status")!;

  const csvPreview =
    document.querySelector<HTMLTableElement>("#csv-preview")!;

  const csvPreviewBody = csvPreview.tBodies[0];

  const csvImportErrors =
    document.querySelector<HTMLUListElement>("#csv-import-errors")!;

  const importCsvButton =
    document.querySelector<HTMLButtonElement>("#import-csv")!;

  let csvReadVersion = 0;

  let pendingCsv: {
    content: string;
    backup: FinanceBackup;
    rows: ImportRow[];
  } | null = null;

  csvFile.onchange = async () => {
    const version = ++csvReadVersion;
    pendingCsv = null;
    const file = csvFile.files?.[0];

    csvPreview.hidden = true;
    csvPreviewBody.replaceChildren();
    csvImportErrors.replaceChildren();
    csvImportStatus.textContent = "";
    importCsvButton.disabled = true;

    if (!file) return;

    try {
      csvImportStatus.textContent = "Đang kiểm tra CSV...";

      const content = await file.text();
      const backup = await createBackup(db);

      if (version !== csvReadVersion) return;

      const result = prepareCsvImport(
        content,
        backup.accounts,
        backup.categories
      );

      const { duplicates, conflicts, newRows } = analyzeCsvIdentity(result.rows, backup);

      const newCount = newRows.length;
      if (result.errors.length === 0 && conflicts.size === 0 && newCount > 0) {
        pendingCsv = {
          content,
          backup,
          rows: newRows,
        };

        importCsvButton.disabled = false;
      }

      const accounts = new Map(
        backup.accounts.map(a => [a.id, a])
      );

      for (const row of result.rows) {
        const tr = csvPreviewBody.insertRow();

        let values: (string | number)[];

        if (row.type === "transfer") {
          const t = row.data;

          values = [
            row.rowNumber,
            t.date,
            "Chuyển tiền",
            accounts.get(t.fromAccountId)!.name,
            accounts.get(t.toAccountId)!.name,
            minorToDecimalString(t.amountMinor, t.currency),
            t.currency,
            t.note,
          ];
        } else {
          const t = row.data;
          const account = accounts.get(t.accountId)!;

          values = [
            row.rowNumber,
            t.date,
            t.refundOfId ? "Hoàn tiền" : t.kind === "income" ? "Thu" : "Chi",
            t.kind === "expense" ? account.name : "",
            t.kind === "income" ? account.name : "",
            minorToDecimalString(t.amountMinor, account.currency),
            account.currency,
            t.note,
          ];
        }

        for (const value of values) {
          tr.insertCell().textContent = String(value);
        }

        const duplicate = duplicates.get(row.rowNumber);
        const conflict = conflicts.get(row.rowNumber);
        const statusCell = tr.insertCell();
        statusCell.textContent = conflict ?? duplicate ?? "Giao dịch mới";
        statusCell.style.color = conflict ? "var(--negative)" : duplicate ? "var(--warning)" : "var(--positive)";

      }

      for (const error of result.errors) {
        const li = document.createElement("li");

        li.textContent =
          `Dòng ${error.rowNumber}: ${error.message}`;

        csvImportErrors.append(li);
      }

      csvPreview.hidden = result.rows.length === 0;

      csvImportStatus.textContent =
        `${file.name} · ` +
        `${result.rows.length} giao dịch hợp lệ · ` +
        `${newCount} giao dịch mới · ` +
        `${duplicates.size} trùng hoặc nghi trùng · ` +
        `${conflicts.size} xung đột · ` +
        `${result.errors.length} lỗi.`;

    } catch (error) {
      if (version !== csvReadVersion) return;

      csvImportStatus.textContent =
        error instanceof Error
          ? error.message
          : "Không đọc được file CSV.";
    }
  };

  importCsvButton.onclick = async () => {
    const pending = pendingCsv;

    if (!pending) return;

    const confirmed = window.confirm(
      `Xác nhận nhập ${pending.rows.length} giao dịch mới vào sổ?`
    );

    if (!confirmed) return;

    importCsvButton.disabled = true;
    csvFile.disabled = true;

    csvImportStatus.textContent = "Đang nhập dữ liệu...";

    try {
      const imported = await commitCsvImport(
        db,
        pending.content,
        pending.rows,
        pending.backup
      );

      pendingCsv = null;
      csvFile.value = "";

      csvPreview.hidden = true;
      csvPreviewBody.replaceChildren();
      csvImportErrors.replaceChildren();

      csvImportStatus.textContent =
        `Đã nhập thành công ${imported} giao dịch mới.`;

    } catch (error) {
      pendingCsv = null;

      csvImportStatus.textContent =
        error instanceof Error
          ? error.message
          : "Nhập CSV thất bại.";

      csvFile.value = "";
      csvPreview.hidden = true;
      csvPreviewBody.replaceChildren();

    } finally {
      csvFile.disabled = false;
    }
  };

  const backupFile = document.querySelector<HTMLInputElement>("#backup-file")!;
  const preview = document.querySelector<HTMLElement>("#restore-preview")!;

  const restoreButton = document.querySelector<HTMLButtonElement>("#restore-backup")!;
  let pending: { backup: FinanceBackup; expected: FinanceBackup } | null = null;

  backupFile.onchange = async () => {
    const file = backupFile.files?.[0];
    pending = null;
    restoreButton.disabled = true;
    preview.textContent = "";
    if (!file) return;

    try {
      const { backup, sourceVersion } = parseBackupWithMetadata(await file.text());
      const expected = await createBackup(db);
      if (backupFile.files?.[0] !== file) return;

      pending = { backup, expected };
      preview.textContent =
        `${file.name} · v${sourceVersion} → v${backup.formatVersion} · ` +
        `${backup.accounts.length} tài khoản · ` +
        `${backup.transactions.length} giao dịch · ` +
        `${backup.transfers.length} lần chuyển · ` +
        `${backup.budgets.length} ngân sách · ` +
        `${backup.loans.length} khoản vay · ` +
        `${backup.loanPayments.length} lần thanh toán · ` +
        `${backup.savingsPlans.length} sổ tiết kiệm · ` +
        `${backup.savingsMovements.length} biến động tiết kiệm · ` +
        `${backup.categories.length} danh mục · ${backup.goals.length} mục tiêu · ${backup.recurringRules.length} lịch định kỳ · ${backup.recordHistory.length} sự kiện lịch sử.`;
      restoreButton.disabled = false;
    } catch (error) {
      if (backupFile.files?.[0] !== file) return;
      preview.textContent = error instanceof Error ? error.message : "File không hợp lệ.";
    }
  };

  restoreButton.onclick = async () => {
    const selected = pending;
    if (!selected) return;
    const { backup, expected } = selected;

    const confirmed = window.confirm(
      `Thay thế toàn bộ sổ bằng ` +
      `${backupFile.files?.[0]?.name}?\n\n` +

      `Sổ sau khôi phục sẽ có:\n` +
      `${backup.accounts.length} tài khoản\n` +
      `${backup.transactions.length} giao dịch\n` +
      `${backup.transfers.length} lần chuyển\n` +
      `${backup.budgets.length} ngân sách\n` +
      `${backup.loans.length} khoản vay\n` +
      `${backup.loanPayments.length} lần thanh toán\n` +
      `${backup.savingsPlans.length} sổ tiết kiệm\n` +
      `${backup.savingsMovements.length} biến động tiết kiệm\n\n` +

      "Toàn bộ dữ liệu hiện tại sẽ bị thay thế. Lịch sử hiện tại cũng sẽ bị thay thế. Nên xuất JSON backup của sổ hiện tại trước khi tiếp tục."
    );
    if (!confirmed) return;

    restoreButton.disabled = true;
    backupFile.disabled = true;

    try {
      await restoreBackup(db, backup, expected);
      pending = null;
      backupFile.value = "";
      try {
        await showAccounts(finance);
        preview.textContent = "Đã khôi phục sổ.";
      } catch {
        preview.textContent = "Đã khôi phục sổ, nhưng chưa cập nhật được giao diện. Hãy tải lại trang.";
      }
    } catch (error) {
      pending = null;
      backupFile.value = "";
      preview.textContent = (error instanceof Error ? error.message : "Khôi phục thất bại.") +
        " Hãy chọn lại file để xem trước.";
    } finally {
      backupFile.disabled = false;
    }
  };

  dateInput.value = today();
  await showAccounts(finance);
  saveButton.disabled = false;

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (saveButton.disabled) return;

    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const currency = data.get("currency");

    if (!isValidCurrency(currency)) {
      status.textContent =
        "Tiền tệ không được hỗ trợ.";

      return;
    }

    if (!name) {
      status.textContent = "Hãy nhập tên tài khoản.";
      return;
    }

    let balance: number;
    try {
      balance = parseMoneyInput(data.get("balance"), currency, "signed");
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Số dư không hợp lệ.";
      return;
    }

    const account: Account = {
      id: crypto.randomUUID(),
      name,
      kind: data.get("kind") as Account["kind"],
      currency,
      openingBalanceMinor: balance,
      openingBalanceDate: dateInput.value,
    };
    if (!isValidAccount(account)) {

      status.textContent =
        "Thông tin tài khoản không hợp lệ.";

      return;
    }

    saveButton.disabled = true;

    try {

      await finance.createAccount(
        account,
        today()
      );

      form.reset();

      dateInput.value = today();

      status.textContent =
        `Đã thêm ${account.name}.`;

      await showAccounts(finance);

    } catch (error) {

      status.textContent =
        error instanceof Error
          ? error.message
          : "Lưu tài khoản thất bại.";

    } finally {

      saveButton.disabled = false;
    }
  };
}

start().catch((error) => {
  status.textContent = `Không mở được database: ${error.message}`;
});