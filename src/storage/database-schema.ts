// Physical IndexedDB schema. Version 11 already shipped; v11 has no DDL.
export const DATABASE_NAME="mafiko";
export const DATABASE_VERSION=11;
type KeyPath=string|string[];
type IndexSpec={name:string;keyPath:KeyPath;unique?:boolean};
type StoreSpec={name:string;since:number;keyPath:string;autoIncrement?:boolean;indexes:IndexSpec[]};
const index=(name:string,keyPath:KeyPath,unique=false):IndexSpec=>({name,keyPath,unique});
const schema:StoreSpec[]=[
    {name:"accounts",since:1,keyPath:"id",indexes:[]},
    {name:"transactions",since:2,keyPath:"id",indexes:[index("byAccount","accountId")]},
    {name:"transfers",since:3,keyPath:"id",indexes:[index("bySource","fromAccountId"),index("byDestination","toAccountId")]},
    {name:"budgets",since:4,keyPath:"id",indexes:[index("byMonthCurrency",["month","currency"])]},
    {name:"loans",since:5,keyPath:"id",indexes:[index("byAccount","accountId"),index("byDirection","direction"),index("byCurrency","currency"),index("byDueDate","dueDate")]},
    {name:"loanPayments",since:5,keyPath:"id",indexes:[index("byLoan","loanId"),index("byAccount","accountId"),index("byDate","date")]},
    {name:"savingsPlans",since:6,keyPath:"id",indexes:[index("byAccount","accountId"),index("byCurrency","currency"),index("byKind","kind"),index("byMaturityDate","maturityDate")]},
    {name:"savingsMovements",since:6,keyPath:"id",indexes:[index("bySavings","savingsId"),index("byAccount","accountId"),index("byDate","date"),index("byKind","kind")]},
    {name:"categories",since:7,keyPath:"id",indexes:[index("byKind","kind"),index("byParent","parentId")]},
    {name:"recordHistory",since:8,keyPath:"sequence",autoIncrement:true,indexes:[index("byId","id",true),index("byRecord",["store","recordId"])]},
    {name:"goals",since:9,keyPath:"id",indexes:[index("byCurrency","currency")]},
    {name:"recurringRules",since:10,keyPath:"id",indexes:[]}
];
export const DATABASE_STORES=Object.freeze(schema.map(s=>s.name));
export type DatabaseErrorCode="DATABASE_BLOCKED"|"DATABASE_NEWER_VERSION"|"DATABASE_SCHEMA_MISMATCH"|"DATABASE_OPEN_FAILED"|"DATABASE_UPGRADE_FAILED";
export class DatabaseError extends Error{
    constructor(readonly code:DatabaseErrorCode,readonly detail?:string){super(code);this.name="DatabaseError";}
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export function assertDatabaseSchema(db:IDBDatabase,tx:IDBTransaction,version=DATABASE_VERSION):void{
    const expected=schema.filter(s=>s.since<=version);
    const fail=(detail:string):never=>{throw new DatabaseError("DATABASE_SCHEMA_MISMATCH",detail);};
    if(!same(Array.from(db.objectStoreNames).sort(),expected.map(s=>s.name).sort()))fail("store-list");
    for(const spec of expected){
        const store=tx.objectStore(spec.name);
        if(!same(store.keyPath,spec.keyPath)||store.autoIncrement!==Boolean(spec.autoIncrement))fail(spec.name+":key");
        if(!same(Array.from(store.indexNames).sort(),spec.indexes.map(i=>i.name).sort()))fail(spec.name+":indexes");
        for(const indexSpec of spec.indexes){
            const idx=store.index(indexSpec.name);
            if(!same(idx.keyPath,indexSpec.keyPath)||idx.unique!==Boolean(indexSpec.unique)||idx.multiEntry)fail(spec.name+":"+indexSpec.name);
        }
    }
}
export function upgradeDatabase(db:IDBDatabase,tx:IDBTransaction,oldVersion:number,seedCategories:()=>readonly object[]):void{
    // Validate the previous layout before doing any DDL. Never repair by deleting stores.
    assertDatabaseSchema(db,tx,oldVersion);
    for(const spec of schema.filter(s=>s.since>oldVersion)){
        const store=db.createObjectStore(spec.name,{keyPath:spec.keyPath,autoIncrement:Boolean(spec.autoIncrement)});
        for(const idx of spec.indexes)store.createIndex(idx.name,idx.keyPath,{unique:Boolean(idx.unique)});
        if(spec.name==="categories")for(const category of seedCategories())store.add(category);
    }
    assertDatabaseSchema(db,tx);
}
