const CONFIRMATION_CLAIM =
  /\b(?:booking|reservation)\s+(?:(?:is|was|has been)\s+)?confirmed\b|\bconfirmed\s+(?:booking|reservation)\b|\b(?:payment received|payment succeeded|payment successful|payment confirmed|payment completed)\b|\b(?:reserva(?:ción)? confirmada|pago recibido|paiement reçu|réservation confirmée|buchung bestätigt|zahlung erhalten|reserva confirmada|pagamento recebido)\b/i;
const AVAILABILITY_CLAIM =
  /\b(?:room|suite)s?\s+(?:is|are)\s+(?:currently\s+)?available\b|\bavailable for (?:your|those|the) dates\b|\bno rooms? (?:are )?available\b|\bwe have availability\b/i;
const PRICE_CLAIM =
  /(?:[$€£₹]\s?\d|\b(?:USD|EUR|GBP|INR)\s?\d|\b(?:price|cost|rate|total)\s+(?:is|starts? at|comes? to)\s+\d)/i;
const OFFER_CLAIM = /\b(?:offer|discount|promotion|deal|package)s?\b/i;

export function enforceConciergeSafety(
  reply: string,
  successfulTools: ReadonlySet<string>,
  locale: string,
): string {
  if (CONFIRMATION_CLAIM.test(reply)) {
    return localized(
      locale,
      "I can’t confirm a reservation or payment here. Please complete the secure booking steps; the resort confirms only after its system verifies the booking and payment.",
      "No puedo confirmar una reserva ni un pago aquí. Completa los pasos seguros de reserva; el resort solo confirma cuando su sistema verifica la reserva y el pago.",
      "Je ne peux pas confirmer une réservation ou un paiement ici. Terminez les étapes sécurisées de réservation ; le resort confirme uniquement après vérification.",
      "Ich kann eine Reservierung oder Zahlung hier nicht bestätigen. Schließen Sie die sichere Buchung ab; das Resort bestätigt erst nach Prüfung durch sein System.",
    );
  }

  if (
    AVAILABILITY_CLAIM.test(reply) &&
    !successfulTools.has("search_availability") &&
    !successfulTools.has("create_checkout_session")
  ) {
    return localized(
      locale,
      "I don’t have a live availability result for that answer. Share your dates, or use the secure booking search to check current availability.",
      "No tengo un resultado de disponibilidad en tiempo real. Comparte tus fechas o usa la búsqueda segura para comprobarla.",
      "Je n’ai pas de résultat de disponibilité en direct. Indiquez vos dates ou utilisez la recherche de réservation sécurisée.",
      "Mir liegt dafür kein aktuelles Verfügbarkeitsergebnis vor. Geben Sie Ihre Reisedaten an oder prüfen Sie die Verfügbarkeit über die sichere Buchungssuche.",
    );
  }

  if (
    PRICE_CLAIM.test(reply) &&
    !successfulTools.has("search_availability") &&
    !successfulTools.has("calculate_price") &&
    !successfulTools.has("create_checkout_session")
  ) {
    return localized(
      locale,
      "I don’t have a live price result for that answer. Share your dates and room selection, or use the secure booking search to calculate the current price.",
      "No tengo un precio en tiempo real para esa respuesta. Comparte tus fechas y habitación o usa la búsqueda segura para calcular el precio actual.",
      "Je n’ai pas de tarif en direct pour cette réponse. Indiquez vos dates et votre chambre ou utilisez la recherche sécurisée pour calculer le tarif.",
      "Mir liegt dafür kein aktueller Preis vor. Geben Sie Ihre Reisedaten und Zimmerwahl an oder berechnen Sie den Preis über die sichere Buchungssuche.",
    );
  }

  if (
    OFFER_CLAIM.test(reply) &&
    !successfulTools.has("get_current_offers") &&
    !successfulTools.has("search_resort_knowledge")
  ) {
    return localized(
      locale,
      "I can only describe offers published by the resort. I don’t have a verified offer result for this answer.",
      "Solo puedo describir ofertas publicadas por el resort. No tengo un resultado verificado para esta respuesta.",
      "Je peux uniquement décrire les offres publiées par le resort. Je n’ai pas de résultat vérifié pour cette réponse.",
      "Ich kann nur vom Resort veröffentlichte Angebote beschreiben. Für diese Antwort liegt mir kein verifiziertes Ergebnis vor.",
    );
  }

  return reply.trim();
}

function localized(locale: string, en: string, es: string, fr: string, de: string): string {
  switch (locale.split("-")[0].toLowerCase()) {
    case "es":
      return es;
    case "fr":
      return fr;
    case "de":
      return de;
    default:
      return en;
  }
}
