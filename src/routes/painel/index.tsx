import { createFileRoute } from "@tanstack/react-router";
import { MarketingDashboard } from "@/components/dashboard/MarketingDashboard";

export const Route = createFileRoute("/painel/")({
  component: MarketingDashboard,

  head: () => ({
    meta: [
      { name: "robots", content: "noindex,nofollow" },
      { title: "Painel de Marketing | Pisos do Bosque" },
      {
        name: "description",
        content: "Painel de anúncios da Pisos do Bosque com resultados de Meta Ads e Google Ads.",
      },
      { property: "og:title", content: "Painel de Marketing | Pisos do Bosque" },
      {
        property: "og:description",
        content: "Resultados e campanhas de Meta Ads e Google Ads da Pisos do Bosque.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});
