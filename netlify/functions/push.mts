import type { Context } from "@netlify/functions";
import * as webpushModule from "web-push";

const webpush =
  (webpushModule as unknown as { default?: typeof webpushModule }).default ??
  webpushModule;

const FIREBASE_DB_URL =
  "https://leads-tracker-app-96ef4-default-rtdb.europe-west1.firebasedatabase.app";

interface StoredSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export default async (req: Request, _context: Context) => {
  const publicKey = Netlify.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Netlify.env.get("VAPID_PRIVATE_KEY");
  const subject =
    Netlify.env.get("VAPID_SUBJECT") || "mailto:admin@example.com";

  if (!publicKey || !privateKey) {
    return Response.json(
      { error: "Push notifications are not configured on the server." },
      { status: 500 }
    );
  }

  if (req.method === "GET") {
    return Response.json({ publicKey });
  }

  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  let body: { sender?: string; text?: string; excludeEndpoint?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const sender = (body.sender || "Someone").trim().slice(0, 60);
  const text = (body.text || "").trim().slice(0, 240);
  const excludeEndpoint = body.excludeEndpoint || "";

  if (!text) {
    return Response.json({ sent: 0, removed: 0 });
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);

  const subRes = await fetch(`${FIREBASE_DB_URL}/pushSubscriptions.json`);
  if (!subRes.ok) {
    return Response.json(
      { error: "Failed to read push subscriptions." },
      { status: 502 }
    );
  }

  const rawSubs = (await subRes.json()) as Record<
    string,
    StoredSubscription
  > | null;

  if (!rawSubs) {
    return Response.json({ sent: 0, removed: 0 });
  }

  const payload = JSON.stringify({
    title: `${sender} — Let's talk`,
    body: text,
    url: "/",
  });

  let sent = 0;
  let removed = 0;

  await Promise.all(
    Object.entries(rawSubs).map(async ([key, sub]) => {
      if (!sub || !sub.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) {
        return;
      }
      if (excludeEndpoint && sub.endpoint === excludeEndpoint) {
        return;
      }

      try {
        await webpush.sendNotification(sub, payload, {
          TTL: 86400,
          urgency: "high",
        });
        sent += 1;
      } catch (err: unknown) {
        const statusCode =
          typeof err === "object" && err !== null && "statusCode" in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          await fetch(
            `${FIREBASE_DB_URL}/pushSubscriptions/${encodeURIComponent(key)}.json`,
            { method: "DELETE" }
          );
          removed += 1;
        }
      }
    })
  );

  return Response.json({ sent, removed });
};
