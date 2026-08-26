import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
// Paused — kept for future re-enable
// import StripeReconTab from "@/components/recon/StripeReconTab";
// import CkoReconTab from "@/components/recon/CkoReconTab";
import ColumnWalletTab from "@/components/recon/ColumnWalletTab";
import LeadFboFundsTab from "@/components/recon/LeadFboFundsTab";
import LeadFboLedgerTab from "@/components/recon/LeadFboLedgerTab";
import { Icon } from "@/components/ui/icon";

const PAUSED_TABS = [
  { id: "stripe", label: "Stripe Payout Recon" },
  { id: "cko", label: "CKO Payout Recon" },
];

const PLACEHOLDER_TABS = [
  { id: "dda-settlement", label: "DDA Settlement MMT Check" },
  { id: "lithic-settlement", label: "Lithic Settlement MMT Check" },
];

export default function Page1Component() {
  return (
    <div className="flex flex-col h-full w-full overflow-auto bg-background">
      {/* Header */}
      <div className="flex items-center gap-3 border-b px-6 py-4">
        <Icon icon="shield-check" className="h-6 w-6 text-primary" />
        <div>
          <h1 className="text-xl font-bold text-foreground">Recon Hub</h1>
          <p className="text-xs text-muted-foreground">
            Finance & FinOps Reconciliation Dashboard
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex-1 px-6 py-4">
        <Tabs defaultValue="column-wallet" className="h-full">
          <TabsList className="w-full justify-start">
            <TabsTrigger value="column-wallet">Column Wallet vs Ledger</TabsTrigger>
            <TabsTrigger value="lead-fbo-funds">Lead FBO Funds</TabsTrigger>
            <TabsTrigger value="lead-fbo-ledger">Lead FBO to Ledger</TabsTrigger>
            {PAUSED_TABS.map((tab) => (
              <TabsTrigger key={tab.id} value={tab.id} className="text-muted-foreground/50">
                {tab.label} (paused)
              </TabsTrigger>
            ))}
            {PLACEHOLDER_TABS.map((tab) => (
              <TabsTrigger key={tab.id} value={tab.id} className="text-muted-foreground/50">
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="column-wallet" className="mt-4">
            <ColumnWalletTab />
          </TabsContent>

          <TabsContent value="lead-fbo-funds" className="mt-4">
            <LeadFboFundsTab />
          </TabsContent>

          <TabsContent value="lead-fbo-ledger" className="mt-4">
            <LeadFboLedgerTab />
          </TabsContent>

          {PAUSED_TABS.map((tab) => (
            <TabsContent key={tab.id} value={tab.id} className="mt-4">
              <div className="flex items-center justify-center h-64 rounded-lg border border-dashed border-amber-300/50 bg-amber-50/30">
                <div className="text-center">
                  <Icon icon="pause-circle" className="h-10 w-10 text-amber-400 mx-auto mb-3" />
                  <p className="text-lg font-medium text-amber-700">Paused</p>
                  <p className="text-sm text-amber-600/70 mt-1">{tab.label} — data fetching disabled</p>
                </div>
              </div>
            </TabsContent>
          ))}

          {PLACEHOLDER_TABS.map((tab) => (
            <TabsContent key={tab.id} value={tab.id} className="mt-4">
              <div className="flex items-center justify-center h-64 rounded-lg border border-dashed border-muted-foreground/30">
                <div className="text-center">
                  <Icon icon="construction" className="h-10 w-10 text-muted-foreground/50 mx-auto mb-3" />
                  <p className="text-lg font-medium text-muted-foreground">Coming soon</p>
                  <p className="text-sm text-muted-foreground/70 mt-1">{tab.label}</p>
                </div>
              </div>
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </div>
  );
}
