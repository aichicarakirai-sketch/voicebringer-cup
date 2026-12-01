const APP_ID = "voicebringer-mcgg-prod";
const SITE_URL = "https://voicebringer-cup.netlify.app";

// Окно напоминания: от 46 до 40 минут до старта матча (чтобы не пропустить тик планировщика)
const REMIND_WINDOW_MIN_MS = 40 * 60 * 1000;
const REMIND_WINDOW_MAX_MS = 46 * 60 * 1000;

async function getFirebaseAuth() {
  const apiKey = process.env.FIREBASE_API_KEY;
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const authRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ returnSecureToken: true }),
    }
  );
  const authData = await authRes.json();
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/artifacts/${APP_ID}/public/data`;
  return { token: authData.idToken, baseUrl };
}

function parseDoc(doc) {
  const fields = doc.fields || {};
  const obj = { id: doc.name.split("/").pop() };
  for (const [k, v] of Object.entries(fields)) {
    if ("stringValue" in v) obj[k] = v.stringValue;
    else if ("integerValue" in v) obj[k] = Number(v.integerValue);
    else if ("doubleValue" in v) obj[k] = Number(v.doubleValue);
    else if ("booleanValue" in v) obj[k] = v.booleanValue;
  }
  return obj;
}

async function sendTg(method, payload) {
  const botToken = process.env.BOT_TOKEN;
  const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json();
}

async function runFortyFiveMinuteReminder() {
  const { token, baseUrl } = await getFirebaseAuth();
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  const [tRes, pRes] = await Promise.all([
    fetch(`${baseUrl}/tournaments?pageSize=50`, { headers }),
    fetch(`${baseUrl}/participants?pageSize=400`, { headers }),
  ]);

  const tJson = await tRes.json();
  const pJson = await pRes.json();

  const tournaments = (tJson.documents || []).map(parseDoc);
  const participants = (pJson.documents || []).map(parseDoc);

  const nowMs = Date.now();
  let sentCount = 0;

  for (const tourney of tournaments) {
    // Игнорируем завершённые турниры
    if (tourney.status === "finished") continue;

    const startMs = Number(tourney.startTimestamp || 0);
    if (!startMs || Number.isNaN(startMs)) continue;

    const diffMs = startMs - nowMs;
    if (diffMs < REMIND_WINDOW_MIN_MS || diffMs > REMIND_WINDOW_MAX_MS) {
      continue;
    }

    const tourneyParticipants = participants.filter(
      (p) =>
        p.tournamentId === tourney.id &&
        p.tgChatId &&
        !p.reminded &&
        !String(p.lobby || "").startsWith("Выбыл")
    );

    for (const player of tourneyParticipants) {
      const minsLeft = Math.max(1, Math.round(diffMs / 60000));
      const tgRes = await sendTg("sendMessage", {
        chat_id: String(player.tgChatId),
        text:
          `⏰ <b>Напоминание о старте матча!</b>\n\n` +
          `До начала турнира <b>${tourney.title}</b> осталось примерно <b>${minsLeft} мин</b>.\n` +
          `• <b>Игрок:</b> ${player.nickname} (<code>${player.gameId}</code>)\n` +
          `• <b>Лобби / статус:</b> ${player.lobby || "Ожидает рассадки"}\n\n` +
          `Проверь готовность в игре и загляни на сайт: ${SITE_URL}`,
        parse_mode: "HTML",
      });

      if (tgRes && tgRes.ok) {
        sentCount++;
        await fetch(`${baseUrl}/participants/${player.id}?updateMask.fieldPaths=reminded`, {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            fields: {
              reminded: { booleanValue: true },
            },
          }),
        });
      }
    }
  }

  return sentCount;
}

exports.handler = async (event) => {
  try {
    // Поддерживаем вызов из Netlify Scheduled Functions / Cron / HTTP POST/GET
    const sentCount = await runFortyFiveMinuteReminder();
    return {
      statusCode: 200,
      body: JSON.stringify({ ok: true, remindedSent: sentCount }),
    };
  } catch (err) {
    console.error("Remind error:", err);
    return {
      statusCode: 200,
      body: JSON.stringify({ ok: false, error: err.message }),
    };
  }
};
