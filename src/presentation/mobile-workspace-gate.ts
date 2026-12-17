// Finance edit and sync share one UI operation lease. Cross-tab protection
// remains the repository CAS; this only prevents conflicting actions in a page.
export class MobileWorkspaceGate {
    private held=false;
    private readonly listeners=new Set<()=>void>();
    get busy(){return this.held;}
    observe(update:()=>void){this.listeners.add(update);}
    private notify(){for(const update of this.listeners)update();}
    acquire():undefined|(()=>void){
        if(this.held)return undefined;
        this.held=true;this.notify();
        let released=false;
        return ()=>{
            if(released)return;
            released=true;this.held=false;this.notify();
        };
    }
}
