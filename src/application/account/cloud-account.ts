import type { AccountProfile } from "../../domain/account/profile";
import type { AccountSecrets } from "../../infrastructure/indexeddb/account-vault";
import type { MobileCredential } from "../mobile-auth-controller";

export class SignInRequired extends Error { constructor() { super("SIGN_IN_REQUIRED"); this.name = "SignInRequired"; } }
export interface SecretStore { readSecrets(): Promise<AccountSecrets>; changeSecrets(change: AccountSecrets): Promise<void> }
export interface RefreshTransport { refresh(token: string, signal: AbortSignal): Promise<MobileCredential> }
type Lock = <T>(task: () => Promise<T>) => Promise<T>;

/**
 * Keeps a signed-in account usable across pages. Tokens are sealed on this
 * device. The single-use refresh token is rotated under a lock, so two tabs never
 * spend the same one.
 */
export class CloudAccount {
    constructor(private readonly profile: AccountProfile, private readonly transport: RefreshTransport, private readonly secrets: SecretStore,
        private readonly lock: Lock, private readonly now: () => number = Date.now) {}
    async token(signal: AbortSignal): Promise<string> {
        return this.lock(async () => {
            const { refreshToken, access } = await this.secrets.readSecrets();
            if (access && access.expiresAt - 60_000 > this.now()) return access.token;
            if (!refreshToken) throw new SignInRequired();
            let next: MobileCredential;
            try { next = await this.transport.refresh(refreshToken, signal); }
            catch (error) {
                if ((error as { rejected?: unknown }).rejected !== true) throw error; // Offline: keep the session.
                await this.secrets.changeSecrets({ refreshToken: undefined, access: undefined });
                throw new SignInRequired();
            }
            // The subject is checked here, before anything is stored for this profile.
            const same = next.identity.issuer === this.profile.issuer && next.identity.subject === this.profile.subject;
            const secondFactor = next.mfa?.enrolled === true && next.mfa.aal !== "aal2";
            await this.secrets.changeSecrets(same && !secondFactor ? { refreshToken: next.refreshToken, access: { token: next.accessToken, expiresAt: next.identity.expiresAt } } : { refreshToken: undefined, access: undefined });
            if (!same || secondFactor) throw new SignInRequired();
            return next.accessToken;
        });
    }
}
