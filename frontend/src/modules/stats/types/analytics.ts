// Analytics types, aliased from the generated OpenAPI schemas: `make check-api-types`
// guards those, and a hand-written copy would drift unseen.

import type { components } from "@/types/api-generated";

type Schemas = components["schemas"];

// Consumption and waste. The report's inner shapes are read off this type where used.
export type ConsumptionStats = components["schemas"]["ConsumptionStats"];

// Cost Analysis
export type CostAnalysis = components["schemas"]["CostAnalysis"];
export type CategoryCostItem = components["schemas"]["CategoryCostItem"];
export type MonthlyTrendItem = components["schemas"]["MonthlyTrendItem"];
export type SavingsOpportunity = components["schemas"]["SavingsOpportunity"];

// Rotation. The row shapes are read off the response type where used, not re-exported
// under second names.
export type RotationAnalysis = Schemas["RotationAnalysisResponse"];

// Smart Alerts
export type SmartAlerts = Schemas["SmartAlertsResponse"];
export type SmartAlert = Schemas["AlertItem"];

// Expense Forecast
export type ExpenseForecast = Schemas["ExpenseForecastResponse"];

// Purchase Patterns
export type PurchasePatterns = Schemas["PurchasePatternsResponse"];

// Reconciliation
export type Reconciliation = Schemas["ReconciliationResponse"];
