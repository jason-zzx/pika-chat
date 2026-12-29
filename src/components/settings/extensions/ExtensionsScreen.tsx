"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import McpScreen from "@/components/settings/mcp/McpScreen";
import SkillsScreen from "@/components/settings/skills/SkillsScreen";
import { useMcpServers } from "@/hooks/use-mcp";
import { useSkills } from "@/hooks/use-skills";
import { cn } from "@/lib/utils";

type ExtensionTab = "skills" | "mcp";

const EXTENSIONS_PATH = "/settings/extensions";

type ExtensionsScreenProps = {
  initialTab: ExtensionTab;
  redirectUri: string;
};

export default function ExtensionsScreen({ initialTab, redirectUri }: ExtensionsScreenProps) {
  const t = useTranslations("Settings.Extensions");
  const skillsTabId = useId();
  const mcpTabId = useId();
  const panelId = useId();
  const [activeTab, setActiveTab] = useState<ExtensionTab>(initialTab);
  const skills = useSkills();
  const servers = useMcpServers();
  const mcpNeedsReauth = (servers.data ?? []).some((server) => server.oauthStatus === "reauthorize");

  const tabs: { key: ExtensionTab; id: string; label: string; count?: number; alert?: boolean }[] = [
    { key: "skills", id: skillsTabId, label: t("skillsTab"), count: skills.data?.length },
    { key: "mcp", id: mcpTabId, label: t("mcpTab"), count: servers.data?.length, alert: mcpNeedsReauth },
  ];

  function selectTab(next: ExtensionTab) {
    setActiveTab(next);
    if (window.location.pathname === EXTENSIONS_PATH) {
      const params = new URLSearchParams(window.location.search);
      params.set("tab", next);
      window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div data-slot="extensions-tabs" className="border-b border-border">
        <div role="tablist" aria-label={t("tabsLabel")} className="flex min-w-0 items-center gap-5">
          {tabs.map((tab) => {
            const selected = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                id={tab.id}
                aria-selected={selected}
                aria-controls={panelId}
                onClick={() => selectTab(tab.key)}
                className={cn(
                  "-mb-px inline-flex h-10 shrink-0 items-center gap-1.5 rounded-t-sm border-b-2 px-0.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  selected
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <span>{tab.label}</span>
                {tab.alert && (
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-destructive" />
                )}
                {tab.count !== undefined && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[11px] leading-none font-medium tabular-nums transition-colors",
                      selected
                        ? "bg-primary/12 text-foreground"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
      <div
        id={panelId}
        role="tabpanel"
        aria-labelledby={activeTab === "skills" ? skillsTabId : mcpTabId}
        className="min-w-0"
      >
        {activeTab === "skills" ? (
          <SkillsScreen />
        ) : (
          <McpScreen redirectUri={redirectUri} />
        )}
      </div>
    </div>
  );
}
