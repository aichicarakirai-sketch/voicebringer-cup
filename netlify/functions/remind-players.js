const APP_ID = "voicebringer-mcgg-prod";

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
    else if ("booleanValue" in v) obj[k] = v.booleanValue;
  }
  return obj;
}

exports.handler = async () => {
  try {
    const botToken = process.env.BOT_TOKEN;
    if (!botToken) return { statusCode: 200, body: "No BOT_TOKEN" };

    const { token, baseUrl } = await getFirebaseAuth();
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const [tRes, pRes] = await Promise.all([
      fetch(`${baseUrl}/tournaments?pageSize=50`, { headers }),
      fetch(`${baseUrl}/participants?pageSize=300`, { headers }),
    ]);

    const tournaments = ((await tRes.json()).documents || []).map(parseDoc);
    const participants = ((await pRes.json()).documents || []).map(parseDoc);

    const now = Date.now();
    const WINDOW_MS = 45 * 60 * 1000; // 45 минут

    for (const t of tournaments) {
      if (!t.startTimestamp || t.status === "finished") continue;
      const timeLeft = t.startTimestamp - now;

      // Если до начала турнира осталось от 1 до 45 минут
      if (timeLeft > 0 && timeLeft <= WINDOW_MS) {
        const minsLeft = Math.max(1, Math.round(timeLeft / 60000));
        const targets = participants.filter(
          (p) =>
            p.tournamentId === t.id &&
            p.confirmed === true &&
            p.tgChatId &&
            p.reminded !== true
        );

        for (const p of targets) {
          const text =
            `⏰ <b>Привет, ${p.nickname}! Ты там про турик не забыл?</b>\n\n` +
            `Турнир <b>«${t.title}»</b> стартует уже через <b>${minsLeft} мин.</b>!\n` +
            `Заходи в Magic Chess: Go Go и будь готов к приглашению в лобби.` +
            `${p.lobby && p.lobby !== "Ожидает" ? `\nТвоё лобби: <b>${p.lobby}</b>` : ""}`;

          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: p.tgChatId,
              text,
              parse_mode: "HTML",
            }),
          });

          // Помечаем, что напоминание отправлено, чтобы не дублировать
          await fetch(
            `${baseUrl}/participants/${p.id}?updateMask.fieldPaths=reminded`,
            {
              method: "PATCH",
              headers,
              body: JSON.stringify({
                fields: { reminded: { booleanValue: true } },
              }),
            }
          );
        }
      }
    }

    return { statusCode: 200, body: "Reminders checked" };
  } catch (err) {
    console.error("Reminder error:", err);
    return { statusCode: 200, body: "Error" };
  }
};
