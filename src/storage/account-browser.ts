import { ask } from "../presentation/shared/ask.js";
import { walletUse } from "../domain/finance/account-lifecycle.js";
import { readDashboardSnapshot } from "../infrastructure/indexeddb/finance-query.js";
import { manageWallet } from "../presentation/wallets/wallet-manager.js";
import { walletState } from "../presentation/wallets/wallet-option.js";
import {compareLedgers,createRestoreCheckpoint,verifyCheckpointFile} from "./data-portability.js";
import type {PortabilityPreview} from "./data-portability";
import { protectBackup, unlockBackup, isProtectedBackup, assertFileSize, BackupProtectionError, MAX_BACKUP_BYTES, MAX_PROTECTED_BYTES, MAX_CSV_BYTES, MAX_EXCEL_BYTES } from "./protected-backup.js";
import { displayDate, localizedError, localizedDiagnostic } from "../presentation/shared/localization.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import { createLedgerView } from "../domain/finance/ledger-view.js";
import { uiIcon } from "../presentation/shared/ui-icons.js";
import { currentLanguage } from "../presentation/shared/localization.js";
import { minorToDecimalString } from "../domain/finance/money.js";
import { formatDisplayMoney as formatMoney } from "../presentation/shared/localization.js";
import { readMoney } from "../presentation/shared/money-entry.js";
import { moneyField } from "../presentation/shared/money-field.js";
import type { Account } from "../domain/finance/account";
import { openDatabase } from "./database.js";
import { createBackup } from "./backup.js";
import type { FinanceBackup } from "./backup";
import { parseBackupWithMetadata, restoreBackup } from "./restore.js";
import { createLedgerCsv } from "./export-csv.js";
import { prepareCsvImport } from "./import-csv.js";
import { analyzeCsvIdentity } from "./csv-identity.js";
import { CSV_V1_HEADER } from "./csv-format.js";
import { mountImportPanel } from "../presentation/import/import-panel.js";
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
const closedBox = document.querySelector<HTMLDetailsElement>("#closed-wallets")!;
const closedList = closedBox.querySelector<HTMLUListElement>("ul")!;
function protectionError(error:unknown):string{
  if(!(error instanceof BackupProtectionError))return localizedError(error);
  switch(error.code){
    case "SIZE":return uiText("File rỗng hoặc vượt giới hạn dung lượng cho phép.","Empty file or file exceeds the size limit.");
    case "PASSWORD":return uiText("Mật khẩu phải có từ 12 đến 1024 ký tự.","Password must have 12–1024 characters.");
    case "FORMAT":return uiText("Định dạng bản sao mã hóa không hợp lệ hoặc chưa được hỗ trợ.","Invalid or unsupported encrypted backup format.");
    case "AUTH":return uiText("Mật khẩu sai hoặc bản sao đã bị thay đổi/hỏng.","Incorrect password or altered/damaged backup.");
    case "CRYPTO":return uiText("Mã hóa cần trình duyệt hỗ trợ Web Crypto trên localhost/HTTPS.","Encryption requires Web Crypto on localhost/HTTPS.");
  }
}
function confirmPlainExport():Promise<boolean>{
  return ask({title:uiText("Xuất file không mã hóa?","Export without encryption?"),action:uiText("Xuất file","Export"),text:uiText("Ai mở được file cũng đọc được số liệu tài chính của bạn. Có thể dùng bản sao mã hóa bên dưới thay thế.","Anyone who opens the file can read your finances. You can use the encrypted backup instead.")});
}

function today(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

let accountsRenderVersion = 0;

async function showAccounts(
  finance: FinanceService,
  db: IDBDatabase
): Promise<void> {

  const version =
    ++accountsRenderVersion;

  try {

    const snapshot = await readDashboardSnapshot(db);
    const accounts = snapshot.accounts;
    const view = createLedgerView(snapshot);

    if (
      version !== accountsRenderVersion
    ) {
      return;
    }

    list.replaceChildren(); closedList.replaceChildren();
    const closedCount = accounts.filter(account => account.status === "closed").length;
    closedBox.hidden = !closedCount;
    closedBox.querySelector("summary")!.textContent = uiText("Ví đã đóng", "Closed wallets") + " (" + closedCount + ")";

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
      const opening=document.createElement("small");opening.textContent=(english?"Opening: ":"Đầu kỳ: ")+formatMoney(account.openingBalanceMinor,account.currency)+" · "+displayDate(account.openingBalanceDate);
      item.append(header,label,amount,opening);
      const actions=document.createElement("div");actions.className="wallet-actions";
      const records=document.createElement("a");records.className="button-link";records.href="./transactions.html?wallet="+encodeURIComponent(account.id);records.textContent=uiText("Giao dịch","Transactions");records.setAttribute("aria-label",uiText("Xem giao dịch của ví ","Show transactions of wallet ")+account.name);
      const state=walletState(account);
      if(state){item.dataset.state=account.status;const badge=document.createElement("span");badge.className="wallet-badge";badge.textContent=state;header.append(badge);}
      const manage=document.createElement("button");manage.type="button";manage.className="wallet-manage";manage.textContent=uiText("Quản lý","Manage");manage.setAttribute("aria-label",uiText("Quản lý ví ","Manage wallet ")+account.name);
      manage.onclick=()=>manageWallet(account,walletUse(snapshot,account.id),command=>finance.changeAccount(command),(kind,amountMinor)=>{
        const wanted=kind==="expense"?"otherExpense":"otherIncome",usual=snapshot.categories.find(category=>category.id===wanted&&!category.archived);
        return finance.createTransaction({id:crypto.randomUUID(),accountId:account.id,kind,categoryId:usual?.id,amountMinor,date:today(),note:uiText("Khớp số dư","Balance match")},account.currency,today());
      },message=>{status.textContent=message;void showAccounts(finance,db);});
      actions.append(records,manage);item.append(actions);(account.status==="closed"?closedList:list).append(item);
    }
    if(!accounts.length){
      const empty=document.createElement("li");empty.className="workspace-empty";empty.append(uiIcon("wallet"),document.createTextNode(english?"No accounts yet. Create your first account.":"Chưa có tài khoản. Hãy thêm tài khoản đầu tiên."));list.append(empty);
    }

  } catch {

    if (
      version === accountsRenderVersion
    ) {
      status.textContent =
        uiText("Không đọc được danh sách tài khoản.", "Could not read accounts.");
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
  moneyField(form.querySelector<HTMLInputElement>('input[name="balance"]')!, () => isValidCurrency(currencySelect.value) ? currencySelect.value : undefined);

  currencySelect.onchange = () => {
    form.querySelector<HTMLInputElement>('[name="balance"]')!.value = "0";
  };
  const exportButton = document.querySelector<HTMLButtonElement>("#export-backup")!;
  const backupStatus = document.querySelector<HTMLElement>("#backup-status")!;

  exportButton.disabled = false;

  exportButton.onclick = async () => {
    if(exportButton.disabled||!await confirmPlainExport())return;
    exportButton.disabled = true;

    try {
      const backup = await createBackup(db);
      const json = JSON.stringify(backup);
      const blob = new Blob([json], { type: "application/json" });
      assertFileSize(blob.size,MAX_BACKUP_BYTES);
      const url = URL.createObjectURL(blob);

      const link = document.createElement("a");
      link.href = url;
      link.download = `mafiko-${backup.exportedAt.replace(/[:.]/g, "-")}.json`;
      link.click();

      window.setTimeout(() => URL.revokeObjectURL(url), 1000);

      backupStatus.textContent =
        uiText("Đã tạo bản sao gồm ", "Backup created: ") +
        uiText(`${backup.accounts.length} tài khoản, `, `${backup.accounts.length} accounts, `) +
        uiText(`${backup.transactions.length} giao dịch, `, `${backup.transactions.length} transactions, `) +
        uiText(`${backup.transfers.length} lần chuyển, `, `${backup.transfers.length} transfers, `) +
        uiText(`${backup.budgets.length} ngân sách, `, `${backup.budgets.length} budgets, `) +
        uiText(`${backup.loans.length} khoản vay, `, `${backup.loans.length} loans, `) +
        uiText(`${backup.loanPayments.length} lần thanh toán, `, `${backup.loanPayments.length} loan payments, `) +
        uiText(`${backup.savingsPlans.length} sổ tiết kiệm và `, `${backup.savingsPlans.length} savings plans and `) +
        uiText(`${backup.savingsMovements.length} biến động tiết kiệm.`, `${backup.savingsMovements.length} savings movements.`);
    } catch (error) {
      backupStatus.textContent =
        error instanceof Error ? protectionError(error) : uiText("Tạo bản sao lưu thất bại.","Backup failed.");
    } finally {
      exportButton.disabled = false;
    }
  };

  const protectButton=document.querySelector<HTMLButtonElement>("#export-protected")!;
  const protectPassword=document.querySelector<HTMLInputElement>("#protect-password")!;
  const protectConfirm=document.querySelector<HTMLInputElement>("#protect-confirm")!;
  const protectedStatus=document.querySelector<HTMLElement>("#protected-status")!;
  protectButton.disabled=false;
  protectButton.onclick=async()=>{
    if(protectButton.disabled)return;
    const password=protectPassword.value,confirmation=protectConfirm.value;
    protectPassword.value="";protectConfirm.value="";
    if(password!==confirmation){protectedStatus.textContent=uiText("Hai mật khẩu không khớp.","Passwords do not match.");return;}
    protectButton.disabled=true;
    try{
      protectedStatus.textContent=uiText("Đang mã hóa...","Encrypting...");
      const backup=await createBackup(db);
      const text=await protectBackup(JSON.stringify(backup),password);
      const url=URL.createObjectURL(new Blob([text],{type:"application/json"}));
      const link=document.createElement("a");
      link.href=url;link.download=`mafiko-protected-${backup.exportedAt.replace(/[:.]/g,"-")}.json`;
      link.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
      protectedStatus.textContent=uiText("Đã tạo bản sao mã hóa.","Encrypted backup created.");
    }catch(error){protectedStatus.textContent=protectionError(error);}
    finally{protectButton.disabled=false;}
  };

  const csvButton =
    document.querySelector<HTMLButtonElement>("#export-csv")!;

  const csvStatus =
    document.querySelector<HTMLElement>("#csv-status")!;

  csvButton.disabled = false;

  csvButton.onclick = async () => {
    if(csvButton.disabled||!await confirmPlainExport())return;
    csvButton.disabled = true;
    csvStatus.textContent = uiText("Đang tạo file CSV...","Creating CSV...");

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
        uiText(`Đã tạo CSV gồm ${backup.transactions.length} giao dịch thu/chi và `, `CSV created: ${backup.transactions.length} income/expense transactions and `) +
        uiText(`${backup.transfers.length} lần chuyển tiền.`, `${backup.transfers.length} transfers.`);

    } catch (error) {
      csvStatus.textContent =
        error instanceof Error ? localizedError(error) : uiText("Xuất CSV thất bại.","CSV export failed.");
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
    if(excelButton.disabled||!await confirmPlainExport())return;
    excelButton.disabled = true;
    excelStatus.textContent = uiText("Đang tạo Excel...","Creating Excel...");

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

      excelStatus.textContent = uiText("Đã xuất file Excel.","Excel exported.");

    } catch (error) {
      excelStatus.textContent =
        error instanceof Error ? localizedError(error) : uiText("Xuất Excel thất bại.","Excel export failed.");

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
        uiText("Đang kiểm tra file Excel...","Checking Excel file...");

      assertFileSize(file.size,MAX_EXCEL_BYTES);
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
          ? uiText("Chuyển tiền","Transfer")
          : row.data.refundOfId ? uiText("Hoàn tiền","Refund") : row.data.kind === "income" ? uiText("Thu","Income") : uiText("Chi","Expense");

        const currency = row.type === "transfer"
          ? row.data.currency
          : accounts.get(row.data.accountId)!.currency;

        const conflict =
          result.conflicts.get(row.rowNumber);

        const duplicate =
          result.duplicates.get(row.rowNumber);

        const statusText =
          conflict !== undefined || duplicate !== undefined ? localizedDiagnostic(conflict ?? duplicate ?? "") : uiText("Giao dịch mới","New transaction");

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
        uiText(`${result.rows.length} giao dịch · `, `${result.rows.length} transactions · `) +
        uiText(`${result.newRows.length} giao dịch mới · `, `${result.newRows.length} new transactions · `) +
        uiText(`${result.duplicates.size} trùng hoặc nghi trùng · `, `${result.duplicates.size} duplicate or possible duplicate · `) +
        uiText(`${result.conflicts.size} xung đột.`, `${result.conflicts.size} conflicts.`);

    } catch (error) {
      if (version !== excelReadVersion) return;

      excelImportStatus.textContent =
        error instanceof Error ? protectionError(error) : uiText("Không đọc được Excel.","Could not read Excel.");
    }
  };

  importExcelButton.onclick = async () => {
    const pending = pendingExcel;

    if (!pending) return;

    const confirmed = await ask({title:uiText(`Nhập ${pending.rows.length} giao dịch từ Excel?`,`Import ${pending.rows.length} transactions from Excel?`),action:uiText("Nhập vào sổ","Import")});

    if (!confirmed) return;

    pendingExcel = null;

    importExcelButton.disabled = true;
    excelFile.disabled = true;

    excelImportStatus.textContent = uiText("Đang nhập Excel...","Importing Excel...");

    try {
      const imported = await commitExcelImport(
        db,
        pending.backup,
        pending.rows
      );

      excelImportStatus.textContent =
        uiText(`Đã nhập thành công ${imported} giao dịch từ Excel.`, `Successfully imported ${imported} transactions from Excel.`);

    } catch (error) {
      excelImportStatus.textContent =
        error instanceof Error ? localizedError(error) : uiText("Nhập Excel thất bại.","Excel import failed.");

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
      csvImportStatus.textContent = uiText("Đang kiểm tra CSV...","Checking CSV...");

      assertFileSize(file.size,MAX_CSV_BYTES);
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
            uiText("Chuyển tiền","Transfer"),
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
            t.refundOfId ? uiText("Hoàn tiền","Refund") : t.kind === "income" ? uiText("Thu","Income") : uiText("Chi","Expense"),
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
        statusCell.textContent = conflict !== undefined || duplicate !== undefined ? localizedDiagnostic(conflict ?? duplicate ?? "") : uiText("Giao dịch mới","New transaction");
        statusCell.style.color = conflict ? "var(--negative)" : duplicate ? "var(--warning)" : "var(--positive)";

      }

      for (const error of result.errors) {
        const li = document.createElement("li");

        li.textContent =
          uiText(`Dòng ${error.rowNumber}: ${error.message}`, `Row ${error.rowNumber}: ${localizedDiagnostic(error.message,"en")}`);

        csvImportErrors.append(li);
      }

      csvPreview.hidden = result.rows.length === 0;

      csvImportStatus.textContent =
        `${file.name} · ` +
        uiText(`${result.rows.length} giao dịch hợp lệ · `, `${result.rows.length} valid transactions · `) +
        uiText(`${newCount} giao dịch mới · `, `${newCount} new transactions · `) +
        uiText(`${duplicates.size} trùng hoặc nghi trùng · `, `${duplicates.size} duplicate or possible duplicate · `) +
        uiText(`${conflicts.size} xung đột · `, `${conflicts.size} conflicts · `) +
        uiText(`${result.errors.length} lỗi.`, `${result.errors.length} errors.`);

    } catch (error) {
      if (version !== csvReadVersion) return;

      csvImportStatus.textContent =
        error instanceof Error ? protectionError(error) : uiText("Không đọc được file CSV.","Could not read CSV.");
    }
  };

  importCsvButton.onclick = async () => {
    const pending = pendingCsv;

    if (!pending) return;

    const confirmed = await ask({title:uiText(`Nhập ${pending.rows.length} giao dịch mới?`,`Import ${pending.rows.length} new transactions?`),action:uiText("Nhập vào sổ","Import")});

    if (!confirmed) return;

    importCsvButton.disabled = true;
    csvFile.disabled = true;

    csvImportStatus.textContent = uiText("Đang nhập dữ liệu...","Importing data...");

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
        uiText(`Đã nhập thành công ${imported} giao dịch mới.`, `Successfully imported ${imported} new transactions.`);

    } catch (error) {
      pendingCsv = null;

      csvImportStatus.textContent =
        error instanceof Error ? localizedError(error) : uiText("Nhập CSV thất bại.","CSV import failed.");

      csvFile.value = "";
      csvPreview.hidden = true;
      csvPreviewBody.replaceChildren();

    } finally {
      csvFile.disabled = false;
    }
  };

  mountImportPanel({
    panel: document.querySelector<HTMLElement>("#import-table-panel")!, finance, maxBytes: MAX_EXCEL_BYTES, load: () => readDashboardSnapshot(db), changed: () => { void showAccounts(finance, db); },
    // Files from this app carry record IDs, so they go through the exact import that uses them.
    handOver(file, sheets) {
      const excel = sheets.some(sheet => sheet.name === "Transactions") && sheets.some(sheet => sheet.name === "Transfers");
      if (!excel && !(sheets.length === 1 && CSV_V1_HEADER.every((title, index) => sheets[0].table[0]?.[index] === title))) return false;
      const input = excel ? excelFile : csvFile, files = new DataTransfer(); files.items.add(file); input.files = files.files;
      const panel = input.closest("details")!; panel.open = true; input.dispatchEvent(new Event("change")); panel.scrollIntoView({ block: "start" });
      return true;
    },
  });

  const backupFile = document.querySelector<HTMLInputElement>("#backup-file")!;
  const preview = document.querySelector<HTMLElement>("#restore-preview")!;

  const restoreButton = document.querySelector<HTMLButtonElement>("#restore-backup")!;
  type RestoreSelection={backup:FinanceBackup;expected:FinanceBackup;report:PortabilityPreview;checkpointVerified:boolean};
  let pending:RestoreSelection|null=null;
  const comparison=document.querySelector<HTMLElement>("#restore-comparison")!;
  const integrity=document.querySelector<HTMLElement>("#restore-integrity")!;
  const totals=document.querySelector<HTMLElement>("#restore-totals")!;
  const differences=document.querySelector<HTMLTableSectionElement>("#restore-differences")!;
  const checkpoint=document.querySelector<HTMLFieldSetElement>("#restore-checkpoint")!;
  const checkpointPassword=document.querySelector<HTMLInputElement>("#checkpoint-password")!;
  const checkpointConfirm=document.querySelector<HTMLInputElement>("#checkpoint-confirm")!;
  const checkpointExport=document.querySelector<HTMLButtonElement>("#checkpoint-export")!;
  const checkpointFile=document.querySelector<HTMLInputElement>("#checkpoint-file")!;
  const checkpointStatus=document.querySelector<HTMLElement>("#checkpoint-status")!;
  let checkpointDigest:string|undefined,checkpointVersion=0;
  function resetComparison(){
    checkpointVersion++;checkpointDigest=undefined;comparison.hidden=true;checkpoint.hidden=true;
    differences.replaceChildren();integrity.textContent="";totals.textContent="";
    checkpointPassword.value="";checkpointConfirm.value="";checkpointFile.value="";
    checkpointExport.disabled=true;checkpointFile.disabled=true;checkpointStatus.textContent="";
  }
  function allowRestore(){
    restoreButton.disabled=!pending||pending.report.requiresCheckpoint&&!pending.checkpointVerified;
  }
  function renderComparison(report:PortabilityPreview){
    comparison.hidden=false;checkpoint.hidden=!report.requiresCheckpoint;checkpointExport.disabled=!report.requiresCheckpoint;
    integrity.textContent=uiText("Bản nhập đã vượt qua kiểm tra toàn vẹn. ","Incoming backup passed integrity checks. ")+
      (report.identical?uiText("Hai sổ giống nhau.","The ledgers are identical."):uiText("Khôi phục là thay thế toàn bộ, không phải gộp dữ liệu.","Restore replaces the ledger; it does not merge data."))+
      (!report.currentHealthy?uiText(" Sổ hiện tại có lỗi; bản sao an toàn giữ nguyên dữ liệu nhưng có thể không khôi phục được bằng luồng thông thường."," Current ledger has integrity problems; the safety copy preserves its data but may not be restorable through the normal workflow."):"");
    const summary=(items:PortabilityPreview["currentTotals"])=>items===null?uiText("Không xác định","Unavailable"):items.length?items.map(item=>formatMoney(item.netWorthMinor,item.currency)).join(" · "):uiText("Không có vị thế","No positions");
    totals.textContent=uiText("Tài sản ròng hiện tại: ","Current net worth: ")+summary(report.currentTotals)+uiText(" | Sau khôi phục: "," | After restore: ")+summary(report.incomingTotals);
    const names:Record<PortabilityPreview["stores"][number]["store"],string>={accounts:uiText("Tài khoản","Accounts"),transactions:uiText("Giao dịch","Transactions"),transfers:uiText("Chuyển tiền","Transfers"),budgets:uiText("Ngân sách","Budgets"),loans:uiText("Khoản vay","Loans"),loanPayments:uiText("Thanh toán khoản vay","Loan payments"),savingsPlans:uiText("Tiết kiệm","Savings"),savingsMovements:uiText("Biến động tiết kiệm","Savings movements"),categories:uiText("Danh mục","Categories"),goals:uiText("Mục tiêu","Goals"),recurringRules:uiText("Định kỳ","Recurring rules"),recordHistory:uiText("Lịch sử","History")};
    for(const row of report.stores){
      const tr=document.createElement("tr");tr.dataset.store=row.store;
      for(const value of [names[row.store],row.added,row.changed,row.removed,row.unchanged]){
        const cell=document.createElement("td");cell.textContent=String(value);tr.append(cell);
      }
      differences.append(tr);
    }
    allowRestore();
  }
  checkpointExport.onclick=async()=>{
    const selected=pending;if(!selected||!selected.report.requiresCheckpoint||checkpointExport.disabled)return;
    const password=checkpointPassword.value,confirmation=checkpointConfirm.value;
    checkpointPassword.value="";checkpointConfirm.value="";
    const version=++checkpointVersion;checkpointDigest=undefined;selected.checkpointVerified=false;
    checkpointFile.value="";checkpointFile.disabled=true;allowRestore();
    if(password!==confirmation){checkpointStatus.textContent=uiText("Hai mật khẩu không khớp.","Passwords do not match.");return;}
    checkpointExport.disabled=true;
    try{
      checkpointStatus.textContent=uiText("Đang tạo bản sao an toàn...","Creating safety copy...");
      const result=await createRestoreCheckpoint(selected.expected,password);
      if(pending!==selected||version!==checkpointVersion)return;
      const url=URL.createObjectURL(result.file),link=document.createElement("a");
      link.href=url;link.download="mafiko-before-restore-"+selected.expected.exportedAt.replace(/[:.]/g,"-")+".json";
      link.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
      checkpointDigest=result.digest;checkpointFile.disabled=false;
      checkpointStatus.textContent=uiText("Đã tạo file mã hóa. Chọn lại file đã lưu để xác minh.","Encrypted file created. Select the saved file to verify it.");
    }catch(error){if(pending===selected&&version===checkpointVersion)checkpointStatus.textContent=protectionError(error);}
    finally{if(pending===selected&&version===checkpointVersion)checkpointExport.disabled=false;}
  };
  checkpointFile.onchange=async()=>{
    const selected=pending,digest=checkpointDigest,file=checkpointFile.files?.[0],version=++checkpointVersion;
    if(!selected||!digest)return;
    selected.checkpointVerified=false;allowRestore();
    if(!file)return;
    try{
      const valid=await verifyCheckpointFile(file,digest);
      if(pending!==selected||version!==checkpointVersion||checkpointFile.files?.[0]!==file)return;
      selected.checkpointVerified=valid;
      checkpointStatus.textContent=valid?uiText("Bản sao an toàn đã xác minh. Giữ file và mật khẩu để phục hồi nếu cần.","Safety copy verified. Keep the file and password for recovery."):uiText("File không khớp bản sao vừa tạo. Chọn đúng file.","File does not match the generated safety copy. Select the correct file.");
      allowRestore();
    }catch(error){if(pending===selected&&version===checkpointVersion)checkpointStatus.textContent=protectionError(error);}
  };

  const unlockPanel=document.querySelector<HTMLElement>("#unlock-panel")!;
  const unlockPassword=document.querySelector<HTMLInputElement>("#unlock-password")!;
  const unlockButton=document.querySelector<HTMLButtonElement>("#unlock-backup")!;
  let readVersion=0,locked:{file:File;text:string}|null=null;
  async function showRestorePreview(text:string,file:File,version:number){
      const {backup,sourceVersion}=parseBackupWithMetadata(text);
      const expected=await createBackup(db);
      if(version!==readVersion||backupFile.files?.[0]!==file)return;
      const report=compareLedgers(expected,backup);
      pending = { backup, expected,report,checkpointVerified:false };
      preview.textContent =
        `${file.name} · v${sourceVersion} → v${backup.formatVersion} · ` +
        uiText(`${backup.accounts.length} tài khoản · `, `${backup.accounts.length} accounts · `) +
        uiText(`${backup.transactions.length} giao dịch · `, `${backup.transactions.length} transactions · `) +
        uiText(`${backup.transfers.length} lần chuyển · `, `${backup.transfers.length} transfers · `) +
        uiText(`${backup.budgets.length} ngân sách · `, `${backup.budgets.length} budgets · `) +
        uiText(`${backup.loans.length} khoản vay · `, `${backup.loans.length} loans · `) +
        uiText(`${backup.loanPayments.length} lần thanh toán · `, `${backup.loanPayments.length} loan payments · `) +
        uiText(`${backup.savingsPlans.length} sổ tiết kiệm · `, `${backup.savingsPlans.length} savings plans · `) +
        uiText(`${backup.savingsMovements.length} biến động tiết kiệm · `, `${backup.savingsMovements.length} savings movements · `) +
        uiText(`${backup.categories.length} danh mục · ${backup.goals.length} mục tiêu · ${backup.recurringRules.length} lịch định kỳ · ${backup.recordHistory.length} sự kiện lịch sử.`, `${backup.categories.length} categories · ${backup.goals.length} goals · ${backup.recurringRules.length} recurring rules · ${backup.recordHistory.length} history events.`);
      renderComparison(report);
      unlockPanel.hidden=true;unlockButton.disabled=true;locked=null;
  }
  backupFile.onchange=async()=>{
    const version=++readVersion,file=backupFile.files?.[0];
    pending=null;locked=null;restoreButton.disabled=true;preview.textContent="";resetComparison();
    unlockPanel.hidden=true;unlockButton.disabled=true;unlockPassword.value="";
    if(!file)return;
    try{
      assertFileSize(file.size,MAX_PROTECTED_BYTES);
      const text=await file.text();
      if(version!==readVersion||backupFile.files?.[0]!==file)return;
      if(isProtectedBackup(text)){
        locked={file,text};unlockPanel.hidden=false;unlockButton.disabled=false;
        preview.textContent=uiText("Bản sao mã hóa. Nhập mật khẩu để xem trước.","Encrypted backup. Enter the password to preview.");
        return;
      }
      assertFileSize(file.size,MAX_BACKUP_BYTES);
      await showRestorePreview(text,file,version);
    }catch(error){
      if(version===readVersion)preview.textContent=protectionError(error);
    }
  };
  unlockButton.onclick=async()=>{
    if(!locked||unlockButton.disabled)return;
    const selected=locked,version=++readVersion,password=unlockPassword.value;
    unlockPassword.value="";unlockButton.disabled=true;pending=null;restoreButton.disabled=true;
    preview.textContent=uiText("Đang giải mã...","Decrypting...");
    try{const text=await unlockBackup(selected.text,password);if(version===readVersion)await showRestorePreview(text,selected.file,version);}
    catch(error){if(version===readVersion)preview.textContent=protectionError(error);}
    finally{if(version===readVersion&&locked===selected)unlockButton.disabled=false;}
  };

  restoreButton.onclick = async () => {
    const selected = pending;
    if (!selected||restoreButton.disabled||selected.report.requiresCheckpoint&&!selected.checkpointVerified) return;
    const { backup, expected } = selected;

    const confirmed = await ask({title:uiText("Thay toàn bộ sổ bằng bản sao này?","Replace the whole ledger with this backup?"),action:uiText("Thay toàn bộ","Replace everything"),text:uiText("Dữ liệu và lịch sử hiện tại sẽ bị thay thế, không gộp lại.","Current data and history are replaced, not merged."),details:[[uiText("File","File"),backupFile.files?.[0]?.name??""],[uiText("Tài khoản","Accounts"),String(backup.accounts.length)],[uiText("Giao dịch","Transactions"),String(backup.transactions.length)],[uiText("Lần chuyển","Transfers"),String(backup.transfers.length)],[uiText("Ngân sách","Budgets"),String(backup.budgets.length)],[uiText("Khoản vay","Loans"),String(backup.loans.length)],[uiText("Sổ tiết kiệm","Savings plans"),String(backup.savingsPlans.length)]],cancel:uiText("Giữ sổ hiện tại","Keep current ledger"),danger:true});
    if (!confirmed) return;

    restoreButton.disabled = true;
    backupFile.disabled = true;checkpointExport.disabled=true;checkpointFile.disabled=true;

    try {
      await restoreBackup(db, backup, expected);
      pending = null;
      backupFile.value = "";resetComparison();
      try {
        await showAccounts(finance, db);
        preview.textContent = uiText("Đã khôi phục sổ.","Ledger restored.");
      } catch {
        preview.textContent = uiText("Đã khôi phục sổ, nhưng chưa cập nhật được giao diện. Hãy tải lại trang.","Ledger restored, but the view could not refresh. Reload the page.");
      }
    } catch (error) {
      pending = null;
      backupFile.value = "";resetComparison();
      preview.textContent = (error instanceof Error ? localizedError(error) : uiText("Khôi phục thất bại.","Restore failed.")) +
        uiText(" Hãy chọn lại file để xem trước."," Select the file again to preview.");
    } finally {
      backupFile.disabled = false;
    }
  };

  // A link to one of the tools opens it; the rest stay folded.
  const openLinked = () => {
    const target = location.hash.length > 1 ? document.getElementById(location.hash.slice(1)) : null, panel = target?.closest("details");
    if (!panel) return;
    panel.open = true; panel.scrollIntoView({ block: "start" }); target!.focus({ preventScroll: true });
  };
  window.addEventListener("hashchange", openLinked);

  dateInput.value = today();
  await showAccounts(finance, db);
  openLinked();
  saveButton.disabled = false;

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (saveButton.disabled) return;

    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const currency = data.get("currency");

    if (!isValidCurrency(currency)) {
      status.textContent =
        uiText("Tiền tệ không được hỗ trợ.","Unsupported currency.");

      return;
    }

    if (!name) {
      status.textContent = uiText("Hãy nhập tên tài khoản.","Enter an account name.");
      return;
    }

    let balance: number;
    try {
      balance = readMoney(data.get("balance"), currency, "signed");
    } catch (error) {
      status.textContent = error instanceof Error ? localizedError(error) : uiText("Số dư không hợp lệ.","Invalid balance.");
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
        uiText("Thông tin tài khoản không hợp lệ.","Invalid account details.");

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
        uiText(`Đã thêm ${account.name}.`, `Added ${account.name}.`);

      await showAccounts(finance, db);

    } catch (error) {

      status.textContent =
        error instanceof Error ? localizedError(error) : uiText("Lưu tài khoản thất bại.","Account save failed.");

    } finally {

      saveButton.disabled = false;
    }
  };
}

start().catch((error) => {
  status.textContent = uiText(`Không mở được database: ${error.message}`, `Could not open database: ${localizedDiagnostic(error.message,"en")}`);
});