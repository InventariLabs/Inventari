import { api, getEveryPage } from "./client";
import type {
  ProductProfile,
  ProfileSwitchRequest,
  ProfileSwitchResponse,
} from "@/types";
import type { components } from "@/types/api-generated";

type OrganizationDTO = components["schemas"]["OrganizationDTO"];

export const onboardingApi = {
  listProfiles: async (): Promise<ProductProfile[]> => {
    return getEveryPage<ProductProfile>("/profiles");
  },

  setup: async (
    profileId: string,
    currency?: string,
    modules?: string[],
    focusModule?: string,
    organizationName?: string,
    country?: string,
    useCountryPreset?: boolean,
  ): Promise<OrganizationDTO> => {
    const response = await api.post<OrganizationDTO>("/onboarding/setup", {
      profile_id: profileId,
      currency,
      modules,
      focus_module: focusModule,
      organization_name: organizationName,
      country,
      use_country_preset: useCountryPreset,
      // The organization's clock: when a day starts for expiry dates, periods
      // and reports. Onboarding does not ask for it: it sends this browser's
      // zone, because an organization without one runs on UTC.
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    return response.data;
  },

  /** The document preset onboarding offers for a country, or null. */
  countryPreset: async (country: string): Promise<string | null> => {
    const response = await api.get<{ preset: string | null }>(
      "/onboarding/country-preset",
      { params: { country } },
    );
    return response.data.preset;
  },

  /**
   * What a profile switch would enable, disable and cascade to, with nothing
   * changed: `applied` is false and no organization comes back.
   */
  previewProfileSwitch: async (
    profileId: string,
  ): Promise<ProfileSwitchResponse> => {
    const body: ProfileSwitchRequest = { profile_id: profileId, dry_run: true };
    const response = await api.post<ProfileSwitchResponse>(
      "/onboarding/switch-profile",
      body,
    );
    return response.data;
  },

  /** Apply a profile switch. The caller invalidates the cache. */
  switchProfile: async (profileId: string): Promise<ProfileSwitchResponse> => {
    const body: ProfileSwitchRequest = {
      profile_id: profileId,
      dry_run: false,
    };
    const response = await api.post<ProfileSwitchResponse>(
      "/onboarding/switch-profile",
      body,
    );
    return response.data;
  },
};
