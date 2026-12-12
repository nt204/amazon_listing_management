import "server-only";

import type { GuideScreen, GuideScreenId } from "@/lib/agents/guide/types";
import { screen as ppcAutobid } from "@/lib/agents/guide/screens/ppc-autobid";
import { screen as ppcManualbid } from "@/lib/agents/guide/screens/ppc-manualbid";
import { screen as ppcNegative } from "@/lib/agents/guide/screens/ppc-negative";
import { screen as ppcSalekw } from "@/lib/agents/guide/screens/ppc-salekw";
import { screen as ppcNewcamp } from "@/lib/agents/guide/screens/ppc-newcamp";
import { screen as autoMockup } from "@/lib/agents/guide/screens/auto-mockup";
import { screen as listing } from "@/lib/agents/guide/screens/listing";
import { screen as accDashboard } from "@/lib/agents/guide/screens/acc-dashboard";
import { screen as nicheResearch } from "@/lib/agents/guide/screens/niche-research";

/** Gói kiến thức của từng màn mà agent Hướng dẫn biết. */
export const GUIDE_SCREENS: Record<GuideScreenId, GuideScreen> = {
  "ppc-autobid": ppcAutobid,
  "ppc-manualbid": ppcManualbid,
  "ppc-negative": ppcNegative,
  "ppc-salekw": ppcSalekw,
  "ppc-newcamp": ppcNewcamp,
  "auto-mockup": autoMockup,
  listing,
  "acc-dashboard": accDashboard,
  "niche-research": nicheResearch,
};
