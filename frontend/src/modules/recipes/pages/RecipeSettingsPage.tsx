import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Database, Scale, Home } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/Tabs";
import IngredientDefaultsPage from "./IngredientDefaultsPage";
import UnitConversionsPage from "./UnitConversionsPage";
import AlwaysAtHomePage from "./AlwaysAtHomePage";

type RecipeSettingsTab = "nutrition" | "conversions" | "exclusions";

/** The page header is the open tab's: on a phone it carries its buttons. */
export default function RecipeSettingsPage() {
  const { t } = useTranslation("recipes");
  const [activeTab, setActiveTab] = useState<RecipeSettingsTab>("nutrition");

  const tabs = [
    {
      id: "nutrition" as RecipeSettingsTab,
      label: t("settings.tab_nutrition"),
      icon: <Database size={15} />,
    },
    {
      id: "conversions" as RecipeSettingsTab,
      label: t("settings.tab_conversions"),
      icon: <Scale size={15} />,
    },
    {
      id: "exclusions" as RecipeSettingsTab,
      label: t("settings.tab_exclusions"),
      icon: <Home size={15} />,
    },
  ];

  return (
    <div className="space-y-4 md:space-y-6 animate-in fade-in duration-300 motion-reduce:animate-none">
      <Tabs
        defaultValue="nutrition"
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as RecipeSettingsTab)}
      >
        <TabsList>
          {tabs.map((tab) => (
            <TabsTrigger key={tab.id} value={tab.id} icon={tab.icon}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <div className="mt-4 md:mt-6">
          <TabsContent value="nutrition">
            <IngredientDefaultsPage />
          </TabsContent>

          <TabsContent value="conversions">
            <UnitConversionsPage />
          </TabsContent>

          <TabsContent value="exclusions">
            <AlwaysAtHomePage />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
