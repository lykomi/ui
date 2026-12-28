import { webcrypto } from "node:crypto";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { initializeMsal } from "@lykomi/agent/msal";
import { AuthProvider } from "../auth-provider.tsx";

it(
  "boots the installed MSAL pair and keeps signed-out content behind the guard",
  { timeout: 15000 },
  async () => {
    const config = {
      clientId: "00000000-0000-4000-8000-000000000001",
      authority: "https://login.microsoftonline.com/common",
      redirectUri: window.location.origin,
      apiScope: "api://example/read",
    };
    vi.stubGlobal("crypto", webcrypto);
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      const client = await initializeMsal(config);
      // Keep real initialization, redirect processing and React context. Stop at navigation.
      const login = vi.spyOn(client, "loginRedirect").mockResolvedValue(undefined);
      await act(async () =>
        root.render(<AuthProvider config={config}>Protected content</AuthProvider>),
      );
      await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(1));
      expect(login).toHaveBeenCalledWith({ scopes: ["openid", "profile", "email"] });
      expect(host.textContent).toBe("");
    } finally {
      await act(async () => root.unmount());
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  },
);
