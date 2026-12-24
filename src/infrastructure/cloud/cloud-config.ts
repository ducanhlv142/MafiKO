import type { MobileCloudConfig } from "./mobile-supabase-auth";
/** Public project address and publishable key from the verified build; undefined when the owner has not set them. */
export async function loadCloudConfig(): Promise<MobileCloudConfig | undefined> {
    if (document.documentElement.dataset.native) return undefined; // The phone app has no network permission yet.
    try {
        const response = await fetch("/mobile-cloud-config.html", { redirect: "error", credentials: "same-origin" });
        if (!response.ok) return undefined;
        const page = new DOMParser().parseFromString(await response.text(), "text/html");
        const read = (name: string) => page.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? "";
        const url = read("mafiko-supabase-url"), key = read("mafiko-supabase-key");
        return url && key ? { url, key } : undefined;
    } catch { return undefined; }
}
