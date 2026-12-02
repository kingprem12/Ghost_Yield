import { render, type RenderOptions } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppProvider } from "@/hooks/use-app";
import type { AppConfig } from "@/lib/config";
import { testConfig } from "./fixtures";

export function createTestQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
}

export function AppWrapper({ children, config = testConfig, queryClient = createTestQueryClient() }: { children: ReactNode; config?: AppConfig; queryClient?: QueryClient }) {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AppProvider config={config}>{children}</AppProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

/** Renders inside the same providers as the app: react-query, tooltips and the app config. */
export function renderWithApp(ui: ReactElement, options: { config?: AppConfig; queryClient?: QueryClient } & Omit<RenderOptions, "wrapper"> = {}) {
  const { config, queryClient, ...rest } = options;
  return render(ui, { wrapper: ({ children }) => <AppWrapper config={config} queryClient={queryClient}>{children}</AppWrapper>, ...rest });
}
