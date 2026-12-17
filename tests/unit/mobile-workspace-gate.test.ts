import {describe,it,expect} from "vitest";
import {MobileWorkspaceGate} from "../../src/presentation/mobile-workspace-gate.js";
describe("mobile workspace operation gate",()=>{
    it("prevents overlapping operations and does not release a newer lease twice",()=>{
        const gate=new MobileWorkspaceGate(),states:boolean[]=[];
        gate.observe(()=>states.push(gate.busy));
        const edit=gate.acquire()!;
        expect(gate.acquire()).toBeUndefined();
        edit();
        const sync=gate.acquire()!;
        edit();
        expect(gate.busy).toBe(true);
        expect(gate.acquire()).toBeUndefined();
        sync();
        expect(states).toEqual([true,false,true,false]);
    });
});
