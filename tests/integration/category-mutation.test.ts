import { planCategoryPreset } from "../../src/domain/finance/category-preset.js";
import {
    describe,
    it,
    expect,
    beforeEach,
    afterEach,
    vi,
} from "vitest";

import { IDBFactory } from "fake-indexeddb";

import { openDatabase } from
    "../../src/storage/database.js";

import {
    parseBackup,
    restoreBackup,
} from "../../src/storage/restore.js";

import { createBackup } from
    "../../src/storage/backup.js";

import { FinanceService } from
    "../../src/application/services/finance-service.js";

import { IndexedDbFinanceRepository } from
    "../../src/infrastructure/indexeddb/finance-repository.js";

import { buildFinanceOverview } from
    "../../src/domain/finance/finance-overview.js";

import {
    makeFinanceFixture,
    TEST_DATE,
} from "../fixtures/finance.fixture";

let db: IDBDatabase;
let finance: FinanceService;

beforeEach(async () => {

    vi.stubGlobal(
        "indexedDB",
        new IDBFactory()
    );

    db = await openDatabase();

    finance = new FinanceService(
        new IndexedDbFinanceRepository(db)
    );

    await restoreBackup(
        db,
        makeFinanceFixture()
    );
});

afterEach(() => {

    db?.close();

    vi.unstubAllGlobals();
});

async function getCategory(id: string) {

    const records =
        await finance.listCategories();

    const category = records.find(
        item => item.id === id
    );

    if (!category) {
        throw new Error(`Missing category: ${id}`);
    }

    return category;
}

async function getCategoryByName(name: string) {

    const records =
        await finance.listCategories();

    const category = records.find(
        item => item.name === name
    );

    if (!category) {
        throw new Error(`Missing category: ${name}`);
    }

    return category;
}

describe("Atomic Category Mutations", () => {

    it("creates custom categories with stable IDs", async () => {

        await finance.createCategory(
            "expense",
            "Cà phê",
            "food"
        );

        const category =
            await getCategoryByName("Cà phê");

        expect(category.id)
            .toMatch(/^custom-/);

        expect(category.kind)
            .toBe("expense");

        expect(category.parentId)
            .toBe("food");

        expect(category.archived)
            .toBe(false);

        expect(
            await finance.listCategories()
        ).toHaveLength(12);
    });

    it("renames categories without modifying financial records", async () => {

        const before =
            await finance.getFinanceSnapshot();

        const food = await getCategory("food");

        await finance.updateCategory(
            food,
            {
                name: "Ẩm thực",
            }
        );

        const after =
            await finance.getFinanceSnapshot();

        expect(
            (await getCategory("food")).name
        ).toBe("Ẩm thực");

        expect(after.transactions)
            .toEqual(before.transactions);

        expect(after.budgets)
            .toEqual(before.budgets);

        expect(after.accounts)
            .toEqual(before.accounts);

        expect(
            buildFinanceOverview(after)
                .currencyTotals
        ).toEqual(
            buildFinanceOverview(before)
                .currencyTotals
        );
    });

    it("rejects concurrent duplicate category creation", async () => {

        const results =
            await Promise.allSettled([

                finance.createCategory(
                    "expense",
                    "Cà phê"
                ),

                finance.createCategory(
                    "expense",
                    "CÀ PHÊ"
                ),
            ]);

        expect(
            results.filter(
                r => r.status === "fulfilled"
            )
        ).toHaveLength(1);

        const rejected = results.find(
            r => r.status === "rejected"
        );

        expect(rejected).toMatchObject({
            status: "rejected",

            reason: {
                code: "CATEGORY_CONFLICT",
            },
        });

        expect(
            await finance.listCategories()
        ).toHaveLength(12);
    });

    it("rejects stale updates from another database connection", async () => {

        const secondDb =
            await openDatabase();

        try {

            const secondFinance =
                new FinanceService(
                    new IndexedDbFinanceRepository(
                        secondDb
                    )
                );

            const first =
                await getCategory("food");

            const stale = (
                await secondFinance.listCategories()
            ).find(
                category => category.id === "food"
            )!;

            await finance.updateCategory(
                first,
                {
                    name: "Ẩm thực",
                }
            );

            await expect(

                secondFinance.updateCategory(
                    stale,
                    {
                        name: "Đồ ăn",
                    }
                )

            ).rejects.toMatchObject({
                code: "RECORD_CONFLICT",
            });

            expect(
                (await getCategory("food")).name
            ).toBe("Ẩm thực");

        } finally {

            secondDb.close();
        }
    });

    it("archives categories while preserving financial history", async () => {

        const food =
            await getCategory("food");

        const before =
            await finance.getFinanceSnapshot();

        await finance.archiveCategory(food);

        const after =
            await finance.getFinanceSnapshot();

        expect(
            (await getCategory("food")).archived
        ).toBe(true);

        expect(after.transactions)
            .toEqual(before.transactions);

        expect(after.budgets)
            .toEqual(before.budgets);

        expect(
            buildFinanceOverview(after)
                .currencyTotals[0]
                .netWorthMinor
        ).toBe(-5852);

        await expect(

            finance.createTransaction(
                {
                    ...before.transactions[0],

                    id: "new-archived-expense",
                },
                "JPY",
                TEST_DATE
            )

        ).rejects.toMatchObject({
            code: "CATEGORY_ARCHIVED",
        });
    });

    it("restores archived categories", async () => {

        await finance.archiveCategory(
            await getCategory("food")
        );

        await finance.restoreCategory(
            await getCategory("food")
        );

        expect(
            (await getCategory("food")).archived
        ).toBe(false);

        await finance.createTransaction(
            {
                id: "restored-category-expense",

                accountId: "wallet-jpy",

                kind: "expense",

                amountMinor: 500,

                date: TEST_DATE,

                note: "Lunch",

                categoryId: "food",
            },
            "JPY",
            TEST_DATE
        );

        const snapshot =
            await finance.getFinanceSnapshot();

        expect(snapshot.transactions)
            .toHaveLength(3);
    });

    it("protects automatically generated system categories", async () => {

        for (const id of [
            "loanCost",
            "loanIncome",
            "savingsInterest",
        ]) {

            await expect(

                finance.archiveCategory(
                    await getCategory(id)
                )

            ).rejects.toMatchObject({
                code: "CATEGORY_PROTECTED",
            });

            expect(
                (await getCategory(id)).archived
            ).toBe(false);
        }
    });

    it("rejects archiving parents with active children", async () => {

        await finance.createCategory(
            "expense",
            "Cà phê",
            "food"
        );

        await expect(

            finance.archiveCategory(
                await getCategory("food")
            )

        ).rejects.toMatchObject({
            code: "CATEGORY_ARCHIVED",
        });

        expect(
            (await getCategory("food")).archived
        ).toBe(false);
    });

    it("rejects circular category mutations atomically", async () => {

        await finance.createCategory(
            "expense",
            "Cà phê",
            "food"
        );

        const child =
            await getCategoryByName("Cà phê");

        const before =
            await finance.listCategories();

        await expect(

            finance.updateCategory(
                await getCategory("food"),
                {
                    name: "Ăn uống",

                    parentId: child.id,
                }
            )

        ).rejects.toMatchObject({
            code: "INVALID_CATEGORY",
        });

        expect(
            await finance.listCategories()
        ).toEqual(before);
    });

    it("requires restoring parents before their children", async () => {

        await finance.createCategory(
            "expense",
            "Cà phê",
            "food"
        );

        const child =
            await getCategoryByName("Cà phê");

        await finance.archiveCategory(child);

        await finance.archiveCategory(
            await getCategory("food")
        );

        await expect(

            finance.restoreCategory(
                await getCategory(child.id)
            )

        ).rejects.toMatchObject({
            code: "CATEGORY_ARCHIVED",
        });

        await finance.restoreCategory(
            await getCategory("food")
        );

        await finance.restoreCategory(
            await getCategory(child.id)
        );

        expect(
            (await getCategory(child.id)).archived
        ).toBe(false);
    });

    it("preserves independent category updates", async () => {

        const food =
            await getCategory("food");

        const salary =
            await getCategory("salary");

        await Promise.all([

            finance.updateCategory(
                food,
                {
                    name: "Ẩm thực",
                }
            ),

            finance.updateCategory(
                salary,
                {
                    name: "Tiền lương",
                }
            ),
        ]);

        expect(
            (await getCategory("food")).name
        ).toBe("Ẩm thực");

        expect(
            (await getCategory("salary")).name
        ).toBe("Tiền lương");
    });

    it("preserves category mutations in JSON backups", async () => {

        await finance.createCategory(
            "expense",
            "Cà phê",
            "food"
        );

        const child =
            await getCategoryByName("Cà phê");

        await finance.archiveCategory(child);

        await finance.updateCategory(
            await getCategory("food"),
            {
                name: "Ẩm thực",
            }
        );

        const backup = await createBackup(db);

        const parsed = parseBackup(
            JSON.stringify(backup)
        );

        expect(parsed.formatVersion).toBe(9);

        expect(parsed.categories)
            .toEqual(backup.categories);

        await restoreBackup(
            db,
            parsed
        );

        expect(
            (await getCategory(child.id)).archived
        ).toBe(true);

        expect(
            (await getCategory("food")).name
        ).toBe("Ẩm thực");
    });
});
describe("Complete category preset transaction", () => {
    it("adds missing records with history and preserves the rest of the ledger; repeat is a no-op", async () => {
        await finance.createCategory("expense", "Cà phê", "food");
        await finance.createCategory("expense", "Xây dựng & cải tạo");
        const before = await createBackup(db);
        const preview = planCategoryPreset(before.categories);
        await finance.applyCategoryPreset(before.categories);
        const after = await createBackup(db);
        expect(after.categories).toHaveLength(before.categories.length + preview.created.length);
        for (const record of before.categories) expect(after.categories.find(r => r.id === record.id)).toEqual(record);
        const added = after.categories.filter(r => !before.categories.some(old => old.id === r.id));
        expect(added).toHaveLength(preview.created.length);
        expect(added.every(r => r.revision === 1 && r.createdAt === r.updatedAt && !!r.createdAt)).toBe(true);
        expect(after.recordHistory.slice(0, before.recordHistory.length)).toEqual(before.recordHistory);
        const newHistory = after.recordHistory.slice(before.recordHistory.length);
        expect(newHistory).toHaveLength(added.length);
        for (const record of added) expect(newHistory.find(e => e.recordId === record.id)).toMatchObject({ store: "categories", operation: "create", before: null, after: record });
        const stable = ({ categories, recordHistory, exportedAt, ...rest }: typeof before) => rest;
        expect(stable(after)).toEqual(stable(before));
        await finance.applyCategoryPreset(after.categories);
        const repeated = await createBackup(db);
        expect(repeated.categories).toEqual(after.categories);
        expect(repeated.recordHistory).toEqual(after.recordHistory);
        // Backup parsing/restore must accept the enlarged catalog and its audit history.
        expect(parseBackup(JSON.stringify(repeated)).categories).toEqual(after.categories);
    });

    it("rejects stale preview without partially adding any categories or history", async () => {
        const expected = await finance.listCategories();
        await finance.createCategory("expense", "Ăn sáng", "food");
        const before = await createBackup(db);
        await expect(finance.applyCategoryPreset(expected)).rejects.toMatchObject({ code: "RECORD_CONFLICT" });
        const after = await createBackup(db);
        expect(after.categories).toEqual(before.categories);
        expect(after.recordHistory).toEqual(before.recordHistory);
    });

    it("serializes simultaneous applies across two tabs", async () => {
        const second = await openDatabase();
        try {
            const other = new FinanceService(new IndexedDbFinanceRepository(second));
            const expected = await finance.listCategories();
            const plan = planCategoryPreset(expected);
            const result = await Promise.allSettled([
                finance.applyCategoryPreset(expected),
                other.applyCategoryPreset(expected),
            ]);
            expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
            expect(result.find(r => r.status === "rejected")).toMatchObject({ reason: { code: "RECORD_CONFLICT" } });
            expect(await finance.listCategories()).toHaveLength(expected.length + plan.created.length);
        } finally {
            second.close();
        }
    });
});
