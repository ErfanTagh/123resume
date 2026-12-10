import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { jobApplicationAPI } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useBillingStatus } from "@/lib/billing";

export const JOB_APPLICATIONS_KEY = ["job-applications"] as const;

/**
 * The user's job applications, shared by the tracker and the header streak
 * badge. Refetches when the tab regains focus, so entries Claude adds through
 * the connector show up without a reload.
 */
export function useJobApplications() {
  const { isAuthenticated } = useAuth();
  // The tracker is a Pro feature: don't ask for it (and trigger the upgrade
  // prompt) on every page for free users.
  // If the plan lookup fails, ask anyway and let the server decide.
  const { data: billing, isError: billingFailed } = useBillingStatus();
  return useQuery({
    queryKey: JOB_APPLICATIONS_KEY,
    queryFn: jobApplicationAPI.getAll,
    enabled: isAuthenticated && (billingFailed || !!billing?.proFeatures),
    staleTime: 60_000,
  });
}

/** Call after creating, editing or deleting an application. */
export function useRefreshJobApplications() {
  const queryClient = useQueryClient();
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: JOB_APPLICATIONS_KEY }),
    [queryClient],
  );
}
