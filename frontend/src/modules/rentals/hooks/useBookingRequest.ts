import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { useRequest, useRequestAnswer } from "./useCustomerPage";

/**
 * The customer's request a new booking is made from: what was asked, and the
 * answer the customer is owed once the booking is saved.
 */
export function useBookingRequest(requestId: string | null) {
  const { t } = useTranslation("rentals");
  const navigate = useNavigate();
  const asked = useRequest(requestId);
  // The booking that accepted the request, while the customer is still to be told.
  const [accepted, setAccepted] = useState<string | null>(null);
  const answer = useRequestAnswer(accepted ? requestId : null);
  const emailed = answer.data?.emailed ? answer.data.email : null;
  const answerFailed = answer.isError;
  const openBooking = () =>
    navigate(`/rentals/bookings/${accepted}`, { replace: true });

  // The answer went by e-mail: nothing is left to pass on.
  useEffect(() => {
    if (!accepted || (!emailed && !answerFailed)) return;
    if (emailed) toast.success(t("requests.answer.sent", { email: emailed }));
    navigate(`/rentals/bookings/${accepted}`, { replace: true });
  }, [accepted, emailed, answerFailed, navigate, t]);

  // Saving closes the request; the form on screen must not say so on its way out.
  const request = accepted ? undefined : asked.data;
  return {
    request,
    waiting: request?.status === "WAITING" ? request : undefined,
    toPassOn:
      accepted && answer.data && !answer.data.emailed ? answer.data : null,
    /** The request the form was filled from; none where it was already closed. */
    idOf: (prefilledFrom: string | null) =>
      prefilledFrom && prefilledFrom === requestId ? requestId : undefined,
    accept: setAccepted,
    openBooking,
  };
}
