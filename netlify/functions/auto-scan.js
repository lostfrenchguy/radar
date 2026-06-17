const TOKEN_CACHE = {
  accessToken: null,
  expiresAt: 0,
};

exports.handler = async function handler(event) {
  if (event.httpMethod === "OPTIONS") return json(204, {});

  try {
    const env = getEnv();
    const params = validateQuery(event.queryStringParameters || {});
    const token = await getAccessToken(env);
    const discovered = [];
    const errors = [];

    for (const origin of params.origins) {
      try {
        const items = await discoverFromOrigin(env, token, origin, params);
        discovered.push(...items);
      } catch (error) {
        errors.push(`${origin}: ${error.message || error}`);
      }
    }

    const unique = dedupe(discovered)
      .sort((a, b) => a.price - b.price)
      .slice(0, params.totalLimit);

    const verified = [];
    for (const deal of unique.slice(0, params.verifyLimit)) {
      const live = await verifyDeal(env, token, deal, params).catch(() => null);
      verified.push(live || deal);
    }

    const deals = [...verified, ...unique.slice(params.verifyLimit)]
      .sort((a, b) => Number(b.verified) - Number(a.verified) || a.price - b.price);

    return json(200, {
      source: "amadeus",
      deals,
      meta: {
        origins: params.origins,
        discovered: discovered.length,
        returned: deals.length,
        verified: deals.filter((deal) => deal.verified).length,
        errors,
      },
    });
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    const status = message.includes("AMADEUS_CLIENT") ? 500 : 400;
    return json(status, { error: "AUTO_SCAN_FAILED", message });
  }
};

function getEnv() {
  const clientId = process.env.AMADEUS_CLIENT_ID;
  const clientSecret = process.env.AMADEUS_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("AMADEUS_CLIENT_ID et AMADEUS_CLIENT_SECRET doivent etre ajoutes dans Netlify.");
  }
  const baseUrl =
    process.env.AMADEUS_BASE_URL ||
    (process.env.AMADEUS_ENV === "production" ? "https://api.amadeus.com" : "https://test.api.amadeus.com");
  return { clientId, clientSecret, baseUrl };
}

function validateQuery(query) {
  const origins = String(query.origins || "GVA,ZRH,BSL,LYS,CDG,ORY")
    .split(",")
    .map((code) => code.trim().toUpperCase())
    .filter((code) => /^[A-Z]{3}$/.test(code))
    .slice(0, 8);
  if (!origins.length) throw new Error("Ajoute au moins un aeroport de depart, exemple GVA.");

  return {
    origins,
    maxPrice: query.maxPrice ? clampInt(query.maxPrice, 50, 20000) : null,
    duration: cleanDuration(query.duration),
    nonStop: query.nonStop === "true",
    currency: /^[A-Z]{3}$/.test(query.currency || "") ? query.currency : "EUR",
    verifyLimit: clampInt(query.verifyLimit || "10", 0, 20),
    totalLimit: clampInt(query.totalLimit || "60", 5, 100),
  };
}

async function getAccessToken(env) {
  if (TOKEN_CACHE.accessToken && TOKEN_CACHE.expiresAt > Date.now() + 60_000) {
    return TOKEN_CACHE.accessToken;
  }

  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: env.clientId,
    client_secret: env.clientSecret,
  });

  const response = await fetch(`${env.baseUrl}/v1/security/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    throw new Error(readableAmadeusError(payload) || "Impossible de recuperer le token Amadeus.");
  }

  TOKEN_CACHE.accessToken = payload.access_token;
  TOKEN_CACHE.expiresAt = Date.now() + Number(payload.expires_in || 1500) * 1000;
  return TOKEN_CACHE.accessToken;
}

async function discoverFromOrigin(env, token, origin, params) {
  const url = buildInspirationUrl(env.baseUrl, origin, params);
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(readableAmadeusError(payload) || "Recherche destinations impossible");

  return (payload.data || []).map((item) => normalizeInspiration(item, params.currency));
}

function buildInspirationUrl(baseUrl, origin, params) {
  const query = new URLSearchParams({
    origin,
    oneWay: "false",
    currency: params.currency,
  });
  if (params.maxPrice) query.set("maxPrice", String(params.maxPrice));
  if (params.duration) query.set("duration", params.duration);
  if (params.nonStop) query.set("nonStop", "true");
  return `${baseUrl}/v1/shopping/flight-destinations?${query.toString()}`;
}

function normalizeInspiration(item, currency) {
  const price = Number(item.price && item.price.total) || 0;
  return {
    id: `${item.origin}-${item.destination}-${item.departureDate || "flex"}-${price}`,
    source: "Amadeus Inspiration",
    verified: false,
    origin: item.origin,
    destination: item.destination,
    destinationName: item.destination,
    departureDate: item.departureDate || "",
    returnDate: item.returnDate || "",
    tripDays: daysBetween(item.departureDate, item.returnDate),
    price,
    cachedPrice: price,
    currency,
    airline: "",
    flightOffersLink: item.links && item.links.flightOffers ? item.links.flightOffers : "",
  };
}

async function verifyDeal(env, token, deal, params) {
  if (!deal.departureDate || !deal.destination) return null;
  const query = new URLSearchParams({
    originLocationCode: deal.origin,
    destinationLocationCode: deal.destination,
    departureDate: deal.departureDate,
    adults: "1",
    currencyCode: params.currency,
    max: "1",
  });
  if (deal.returnDate) query.set("returnDate", deal.returnDate);
  if (params.maxPrice) query.set("maxPrice", String(params.maxPrice));
  if (params.nonStop) query.set("nonStop", "true");

  const response = await fetch(`${env.baseUrl}/v2/shopping/flight-offers?${query.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.data || !payload.data.length) return null;

  const offer = payload.data[0];
  const carriers = (payload.dictionaries && payload.dictionaries.carriers) || {};
  const segments = (offer.itineraries && offer.itineraries[0] && offer.itineraries[0].segments) || [];
  const first = segments[0] || {};
  const carrierCode = first.carrierCode || "";

  return {
    ...deal,
    source: "Amadeus Flight Offers",
    verified: true,
    price: Number(offer.price && (offer.price.grandTotal || offer.price.total)) || deal.price,
    currency: (offer.price && offer.price.currency) || params.currency,
    airline: carriers[carrierCode] || carrierCode || "",
    stops: Math.max(0, segments.length - 1),
    seats: offer.numberOfBookableSeats || null,
  };
}

function dedupe(items) {
  const map = new Map();
  for (const item of items) {
    if (!item.price) continue;
    const key = `${item.origin}-${item.destination}-${item.departureDate}-${item.returnDate}`;
    const existing = map.get(key);
    if (!existing || item.price < existing.price) map.set(key, item);
  }
  return [...map.values()];
}

function readableAmadeusError(payload) {
  const first = payload && payload.errors && payload.errors[0];
  if (!first) return "";
  return [first.title, first.detail].filter(Boolean).join(" - ");
}

function cleanDuration(value) {
  const duration = String(value || "").trim();
  return /^\d{1,2}(,\d{1,2})?$/.test(duration) ? duration : "";
}

function clampInt(value, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function daysBetween(start, end) {
  if (!start || !end) return null;
  const diff = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(diff)) return null;
  return Math.round(diff / 86400000);
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
    body: statusCode === 204 ? "" : JSON.stringify(body),
  };
}
