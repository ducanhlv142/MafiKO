import {describe,it,expect} from "vitest";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
import {applySharedCommand} from "../../src/application/commands/shared-ledger-command.js";
import {buildFinanceOverview} from "../../src/domain/finance/finance-overview.js";
import {inspectFinanceIntegrity} from "../../src/storage/integrity.js";
import {summarizeLoan} from "../../src/domain/finance/debt.js";
import {summarizeSavings} from "../../src/domain/finance/savings.js";
import {nextOccurrence} from "../../src/domain/finance/recurring.js";
import type {FinanceBackup} from "../../src/storage/backup";
const date="2026-11-26",at="2026-12-15T09:00:00.000Z",wallet="wallet-jpy";
let n=0;const clock={at,maxDate:"2026-12-15",id:()=>"00000000-0000-4000-8000-"+String(++n).padStart(12,"0")};
function apply(b:FinanceBackup,c:object){const original=JSON.stringify(b),next=applySharedCommand(b,c,clock);expect(JSON.stringify(b)).toBe(original);expect(inspectFinanceIntegrity(next).ok).toBe(true);return next;}
const worth=(b:FinanceBackup)=>buildFinanceOverview(b).currencyTotals.find(t=>t.currency==="JPY")!.netWorthMinor;
describe("Advanced account ledger operations",()=>{
    it("transfers preserve net worth, support edit/delete and reject different currencies",()=>{
        let b=makeFinanceFixture();b.accounts.push({...b.accounts[0],id:"bank",name:"Bank",openingBalanceMinor:0});
        const initial=worth(b),cmd={type:"transfer.create",fromAccountId:wallet,toAccountId:"bank",amountMinor:100,date,note:"Move"};
        b=apply(b,cmd);const id=b.transfers[0].id;expect(worth(b)).toBe(initial);
        b=apply(b,{...cmd,type:"transfer.update",id,amountMinor:300});expect(b.transfers[0].revision).toBe(2);expect(worth(b)).toBe(initial);
        b=apply(b,{type:"transfer.delete",id});expect(b.transfers).toHaveLength(0);
        b.accounts.push({...b.accounts[0],id:"usd",currency:"USD"});expect(()=>applySharedCommand(b,{...cmd,toAccountId:"usd"},clock)).toThrow();
        expect(()=>applySharedCommand(b,{...cmd,toAccountId:wallet},clock)).toThrow();
    });
    it("upserts a budget with deterministic id and audit, then deletes it",()=>{
        let b=makeFinanceFixture();const cmd={type:"budget.save",month:"2026-11",currency:"JPY",categoryId:"food",limitMinor:7000};
        b=apply(b,cmd);expect(b.budgets[0].limitMinor).toBe(7000);expect(b.recordHistory[0].operation).toBe("update");
        b=apply(b,{...cmd,month:"2026-12"});expect(b.budgets).toHaveLength(2);
        b=apply(b,{type:"budget.delete",id:"2026-12:JPY:food"});expect(b.budgets).toHaveLength(1);
        expect(()=>applySharedCommand(b,{...cmd,categoryId:"salary"},clock)).toThrow();
    });
    it("creates loans and payments, blocks overpayment and deletion with payments",()=>{
        let b=makeFinanceFixture();const start=worth(b);
        b=apply(b,{type:"loan.create",accountId:wallet,direction:"borrowed",counterparty:"New lender",principalMinor:1000,startDate:date,dueDate:"",annualRateBps:500,note:""});
        const l=b.loans.at(-1)!;expect(worth(b)).toBe(start);
        const pay={type:"loan.payment",loanId:l.id,accountId:wallet,principalMinor:400,interestMinor:25,feeMinor:5,date,note:""};
        expect(()=>applySharedCommand(b,{...pay,principalMinor:1001},clock)).toThrow();
        b=apply(b,pay);expect(summarizeLoan(l,b.loanPayments).remainingPrincipalMinor).toBe(600);expect(worth(b)).toBe(start-30);
        expect(()=>applySharedCommand(b,{type:"loan.delete",id:l.id},clock)).toThrow();
        b=apply(b,{type:"loan.payment.delete",id:b.loanPayments.at(-1)!.id});b=apply(b,{type:"loan.delete",id:l.id});expect(worth(b)).toBe(start);
    });
    it("opens savings, deposits and records interest; blocks overdraft and unsafe deletion",()=>{
        let b=makeFinanceFixture();const start=worth(b);
        b=apply(b,{type:"savings.create",accountId:wallet,name:"New plan",kind:"flexible",initialMinor:1000,startDate:date,maturityDate:"",annualRateBps:300,interestMethod:"simple",note:""});
        const p=b.savingsPlans.at(-1)!;expect(worth(b)).toBe(start);
        const move={type:"savings.movement",savingsId:p.id,accountId:wallet,kind:"deposit",amountMinor:200,date,note:""};
        b=apply(b,move);expect(worth(b)).toBe(start);expect(summarizeSavings(p,b.savingsMovements).balanceMinor).toBe(1200);
        b=apply(b,{...move,kind:"interestCapitalized",amountMinor:20});expect(worth(b)).toBe(start+20);
        expect(()=>applySharedCommand(b,{...move,kind:"withdrawal",amountMinor:1221},clock)).toThrow();
        expect(()=>applySharedCommand(b,{type:"savings.delete",id:p.id},clock)).toThrow();
        b=apply(b,{type:"savings.movement.delete",id:b.savingsMovements.at(-1)!.id});
        b=apply(b,{type:"savings.movement.delete",id:b.savingsMovements.at(-1)!.id});b=apply(b,{type:"savings.delete",id:p.id});expect(worth(b)).toBe(start);
    });
    it("manual goals update without changing financial balances",()=>{
        let b=makeFinanceFixture();const cmd={type:"goal.save",id:"",name:"Travel",currency:"JPY",targetMinor:20000,manualMinor:500,deadline:"",note:""};
        b=apply(b,cmd);const id=b.goals[0].id;const total=worth(b);
        b=apply(b,{...cmd,id,manualMinor:700});expect(b.goals[0].manualMinor).toBe(700);expect(worth(b)).toBe(total);
        b=apply(b,{type:"goal.delete",id});expect(b.goals).toHaveLength(0);
    });
    it("recurring commands post once, skip without posting and preserve audit cursor",()=>{
        let b=makeFinanceFixture();const initial=worth(b);
        b=apply(b,{type:"recurring.create",name:"Daily",accountId:wallet,kind:"expense",amountMinor:100,categoryId:"food",frequency:"daily",startDate:date,endDate:"",note:"Recurring"});
        const id=b.recurringRules[0].id,advance={type:"recurring.advance",id,date,action:"post"};
        b=apply(b,{type:"recurring.pause",id,paused:true});expect(()=>applySharedCommand(b,advance,clock)).toThrow();
        b=apply(b,{type:"recurring.pause",id,paused:false});b=apply(b,advance);expect(worth(b)).toBe(initial-100);
        expect(b.recurringRules[0].cursor).toBe(1);expect(()=>applySharedCommand(b,advance,clock)).toThrow();
        b=apply(b,{...advance,date:nextOccurrence(b.recurringRules[0])!,action:"skip"});expect(b.recurringRules[0].cursor).toBe(2);expect(worth(b)).toBe(initial-100);
        b=apply(b,{type:"recurring.delete",id});expect(b.recurringRules).toHaveLength(0);expect(b.transactions.some(t=>t.id.startsWith("recurring:"))).toBe(true);
    });
    it("category hierarchy is validated, protected category cannot be archived",()=>{
        let b=makeFinanceFixture();
        b=apply(b,{type:"category.create",name:"Custom dining",kind:"expense",parentId:"food"});
        const id=b.categories.at(-1)!.id;
        b=apply(b,{type:"category.update",id,name:"Dining revised",parentId:"food",archived:false});expect(b.categories.at(-1)!.name).toBe("Dining revised");
        expect(()=>applySharedCommand(b,{type:"category.update",id,name:"Cycle",parentId:id,archived:false},clock)).toThrow();
        expect(()=>applySharedCommand(b,{type:"category.update",id:"loanCost",name:"Protected",parentId:"",archived:true},clock)).toThrow();
        b=apply(b,{type:"category.update",id,name:"Dining revised",parentId:"food",archived:true});expect(b.categories.at(-1)!.archived).toBe(true);
    });
    it("rejects unexpected fields, unsafe integers, negative amounts and unsupported actions",()=>{
        const b=makeFinanceFixture(),cmd={type:"budget.save",month:"2026-11",currency:"JPY",categoryId:"food",limitMinor:1000};
        for(const bad of [{...cmd,owner:"other"},{...cmd,limitMinor:-1},{...cmd,limitMinor:1.2},{...cmd,limitMinor:Number.MAX_SAFE_INTEGER+1},{type:"anything"},{type:"recurring.pause",id:"r",paused:"true"}])expect(()=>applySharedCommand(b,bad,clock)).toThrow();
    });
});
