const APP_ID = "voicebringer-mcgg-prod";
const SITE_URL = "https://voicebringer-cup.netlify.app";

const BTN_STATUS = "📋 Моя заявка";
const BTN_TOURNAMENT = "🏆 Турнир и сетка";
const BTN_STREAM = "📺 Сайт и эфир";
const BTN_RULES = "📜 Правила";

const MAIN_MENU_KEYBOARD = {
  keyboard: [
    [{ text: BTN_STATUS }, { text: BTN_TOURNAMENT }],
    [{ text: BTN_STREAM }, { text: BTN_RULES }],
  ],
  resize_keyboard: true,
};

const RULES_TEXT =
  `📜 <b>Правила турниров Voicebringer // MCGG</b>\n\n` +
  `• <b>Формат:</b> лобби на 8 игроков. Из каждого лобби в следующий этап проходят <b>Топ-4</b> (очки текущего этапа при переходе сбрасываются).\n` +
  `• <b>Очки за раунд:</b> 1 место — <b>8 pts</b>, 2 — 7, 3 — 6, 4 — 5, 5 — 4, 6 — 3, 7 — 2, 8 — 1 pt.\n` +
  `• <b>Check-in и явка:</b> подтверждение открывается за 45 минут до старта. Опоздание в лобби более чем на 5 минут — 0 pts за раунд и возможная замена резервом.\n` +
  `• <b>Честная игра:</b> тиминг, сговоры, оскорбления и неспортивное поведение запрещены и ведут к дисквалификации.\n` +
  `• <b>Регламент целиком:</b> ${SITE_URL}`;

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

function normalizeHandle(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?t\.me\//i, "")
    .replace(/^@+/, "")
    .split(/[/?#\s]/)[0]
    .trim();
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

async function fetchTournamentAndParticipants(baseUrl, headers) {
  const [pRes, tRes] = await Promise.all([
    fetch(`${baseUrl}/participants?pageSize=300`, { headers }),
    fetch(`${baseUrl}/tournaments?pageSize=50`, { headers }),
  ]);
  const pJson = await pRes.json();
  const tJson = await tRes.json();
  const participants = (pJson.documents || []).map(parseDoc);
  const tournaments = (tJson.documents || [])
    .map(parseDoc)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return { participants, tournaments };
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 200, body: "Voicebringer Bot Active" };
  }

  try {
    const body = JSON.parse(event.body || "{}");

    // 0. ВЫЗОВ С САЙТА / АДМИНКИ: УВЕДОМИТЬ ИГРОКА О ПОПАДАНИИ В ЛОББИ
    if (body.action === "notify_lobby") {
      const { chatId, nickname, lobby, tournamentTitle } = body;
      if (!chatId || !lobby) {
        return { statusCode: 400, body: "Missing chatId or lobby" };
      }

      const tgRes = await sendTg("sendMessage", {
        chat_id: String(chatId),
        text:
          `🎮 <b>Ты распределён в лобби!</b>\n\n` +
          `Игрок: <b>${nickname || "Участник"}</b>\n` +
          `Турнир: <b>${tournamentTitle || "Турнир Voicebringer"}</b>\n` +
          `Твоё лобби: <b>${lobby}</b>\n\n` +
          `Посмотреть сетку и актуальное расписание можно на сайте: ${SITE_URL}`,
        parse_mode: "HTML",
        reply_markup: MAIN_MENU_KEYBOARD,
      });

      if (!tgRes.ok) {
        console.error("Telegram sendMessage failed:", tgRes);
        return {
          statusCode: 200,
          body: JSON.stringify({ ok: false, tgError: tgRes }),
        };
      }

      return { statusCode: 200, body: "Lobby notification sent" };
    }

    const update = body;
    const { token, baseUrl } = await getFirebaseAuth();
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // 1. ОБРАБОТКА КОМАНД, 4 КНОПОК И СООБЩЕНИЙ В ЛИЧКЕ
    if (update.message && update.message.text) {
      const msg = update.message;
      const chatId = msg.chat.id;
      const username = normalizeHandle(msg.from && msg.from.username);
      const rawText = msg.text.trim();
      const lowerText = rawText.toLowerCase();

      // Кнопка 4: Правила турнира
      if (rawText === BTN_RULES || lowerText === "/rules" || lowerText === "правила") {
        await sendTg("sendMessage", {
          chat_id: chatId,
          text: RULES_TEXT,
          parse_mode: "HTML",
          reply_markup: MAIN_MENU_KEYBOARD,
        });
        return { statusCode: 200, body: "OK" };
      }

      // Кнопка 3: Сайт и эфир
      if (rawText === BTN_STREAM || lowerText === "/stream" || lowerText === "эфир") {
        const { tournaments } = await fetchTournamentAndParticipants(baseUrl, headers);
        const activeTourney =
          tournaments.find((t) => t.status === "live") ||
          tournaments.find((t) => t.status === "open") ||
          tournaments[0];

        await sendTg("sendMessage", {
          chat_id: chatId,
          text:
            `📺 <b>Сайт и трансляция Voicebringer</b>\n\n` +
            (activeTourney
              ? `Актуальный турнир: <b>${activeTourney.title}</b> (${activeTourney.date || "дата уточняется"})\n`
              : "") +
            `• Платформа и сетка: ${SITE_URL}\n` +
            `• Встроенный плеер эфира доступен на главной странице сайта во время трансляции.`,
          parse_mode: "HTML",
          reply_markup: MAIN_MENU_KEYBOARD,
        });
        return { statusCode: 200, body: "OK" };
      }

      // Кнопка 2: Турнир и сетка
      if (rawText === BTN_TOURNAMENT || lowerText === "/bracket" || lowerText === "сетка") {
        const { participants, tournaments } = await fetchTournamentAndParticipants(baseUrl, headers);
        const activeTourney =
          tournaments.find((t) => t.status === "open") ||
          tournaments.find((t) => t.status === "live") ||
          tournaments[0];

        if (!activeTourney) {
          await sendTg("sendMessage", {
            chat_id: chatId,
            text: `🏆 Сейчас нет активных турниров. Следи за анонсами на сайте: ${SITE_URL}`,
            parse_mode: "HTML",
            reply_markup: MAIN_MENU_KEYBOARD,
          });
          return { statusCode: 200, body: "OK" };
        }

        const count = participants.filter((p) => p.tournamentId === activeTourney.id).length;
        await sendTg("sendMessage", {
          chat_id: chatId,
          text:
            `🏆 <b>${activeTourney.title}</b>\n\n` +
            `• <b>Дата:</b> ${activeTourney.date || "—"}\n` +
            `• <b>Формат:</b> ${activeTourney.format || "8-Player FFA"}\n` +
            `• <b>Призовой фонд:</b> ${activeTourney.prize || "—"}\n` +
            `• <b>Заявок:</b> ${count} / ${activeTourney.maxSlots || 32}\n\n` +
            `Сетка и таблица лидеров: ${SITE_URL}`,
          parse_mode: "HTML",
          reply_markup: MAIN_MENU_KEYBOARD,
        });
        return { statusCode: 200, body: "OK" };
      }

      // Кнопка 1: Моя заявка (проверка статуса, лобби и очков)
      if (rawText === BTN_STATUS || lowerText === "/status" || lowerText === "статус") {
        if (!username) {
          await sendTg("sendMessage", {
            chat_id: chatId,
            text: `⚠️ У тебя не задан <b>@username</b> в Telegram. Задай его в настройках и укажи при регистрации на сайте (${SITE_URL}).`,
            parse_mode: "HTML",
            reply_markup: MAIN_MENU_KEYBOARD,
          });
          return { statusCode: 200, body: "OK" };
        }

        const { participants, tournaments } = await fetchTournamentAndParticipants(baseUrl, headers);
        const userApps = participants
          .filter((p) => normalizeHandle(p.contact || p.tgUsername) === username)
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

        if (userApps.length === 0) {
          await sendTg("sendMessage", {
            chat_id: chatId,
            text:
              `📋 Заявок на <b>@${username}</b> пока не найдено.\n\n` +
              `Подать заявку можно на сайте: ${SITE_URL}`,
            parse_mode: "HTML",
            reply_markup: MAIN_MENU_KEYBOARD,
          });
          return { statusCode: 200, body: "OK" };
        }

        const latest = userApps[0];
        const tourney = tournaments.find((t) => t.id === latest.tournamentId);
        const tgBadge =
          latest.tgStatus === "reserve"
            ? "⏳ Резерв"
            : latest.confirmed || latest.tgStatus === "main"
              ? "✅ Подтверждена"
              : "🕒 Ожидает подтверждения";

        await sendTg("sendMessage", {
          chat_id: chatId,
          text:
            `📋 <b>Твоя заявка</b>\n\n` +
            `• <b>Турнир:</b> ${tourney ? tourney.title : "Турнир Voicebringer"}\n` +
            `• <b>Ник в игре:</b> ${latest.nickname}\n` +
            `• <b>Game ID:</b> <code>${latest.gameId}</code>\n` +
            `• <b>Статус:</b> ${tgBadge}\n` +
            `• <b>Лобби:</b> ${latest.lobby || "Ожидает"}\n` +
            `• <b>Очки этапа:</b> ${latest.points || 0} pts (${latest.matches || 0} раунд.)`,
          parse_mode: "HTML",
          reply_markup: MAIN_MENU_KEYBOARD,
        });
        return { statusCode: 200, body: "OK" };
      }

      // Обработка /start и приветствий
      const isStartCommand = rawText.startsWith("/start");
      const isSimpleGreetingOrStart =
        msg.chat.type === "private" &&
        ["старт", "start", "привет", "ку", "хай", "заявка", "турнир", "меню"].includes(lowerText);

      if (isStartCommand || isSimpleGreetingOrStart) {
        if (!username) {
          await sendTg("sendMessage", {
            chat_id: chatId,
            text:
              `Привет! 👋\n\n` +
              `У тебя в Telegram не задан <b>@username</b>. Пожалуйста, укажи юзернейм в настройках Telegram и в заявке на сайте (${SITE_URL}), иначе бот не сможет привязать профиль к турниру.`,
            parse_mode: "HTML",
            reply_markup: MAIN_MENU_KEYBOARD,
          });
          return { statusCode: 200, body: "OK" };
        }

        const startParam = isStartCommand ? (rawText.split(" ")[1] || "") : "";
        const { participants, tournaments } = await fetchTournamentAndParticipants(baseUrl, headers);

        const isEligibleTournament = (tourneyId) => {
          const t = tournaments.find((item) => item.id === tourneyId);
          if (!t) return false;
          if (t.status && t.status !== "open") return false;
          if (t.startTimestamp && Number(t.startTimestamp) < Date.now() - 3600 * 1000) return false;
          return true;
        };

        let matched = startParam
          ? participants.find((p) => p.id === startParam && isEligibleTournament(p.tournamentId))
          : null;

        if (!matched) {
          matched = participants
            .filter((p) => {
              if (!isEligibleTournament(p.tournamentId)) return false;
              const cleanContact = normalizeHandle(p.contact || p.tgUsername);
              return cleanContact && cleanContact === username;
            })
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
        }

        if (!matched) {
          await sendTg("sendMessage", {
            chat_id: chatId,
            text:
              `Привет, @${username}! 👋\n\n` +
              `Сейчас нет активной заявки на открытый турнир для твоего Telegram.\n` +
              `1. Убедись, что турнир ещё не начался/не завершён и ты подал заявку на сайте (${SITE_URL}) с указанием <b>@${username}</b>.\n` +
              `2. После подачи заявки нажми кнопку <b>«Подтвердить в Telegram-боте»</b>.\n\n` +
              `Используй кнопки меню ниже для навигации.`,
            parse_mode: "HTML",
            reply_markup: MAIN_MENU_KEYBOARD,
          });
          return { statusCode: 200, body: "OK" };
        }

        const tourney = tournaments.find((t) => t.id === matched.tournamentId);
        const tourneyTitle = tourney ? tourney.title : "Турнир Voicebringer";
        const tourneyDate = tourney ? tourney.date : "";

        await sendTg("sendMessage", {
          chat_id: chatId,
          text:
            `🔥 <b>Найдена заявка с сайта!</b>\n\n` +
            `• <b>Ник в игре:</b> ${matched.nickname}\n` +
            `• <b>Game ID:</b> <code>${matched.gameId}</code>\n` +
            `• <b>Telegram:</b> @${username}\n` +
            `• <b>Турнир:</b> ${tourneyTitle} (${tourneyDate})\n\n` +
            `Вы <b>${matched.nickname}</b> и выбрали этот турнир — всё верно?`,
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: "✅ Подтвердить заявку на участие",
                  callback_data: `confirm_main:${matched.id}`,
                },
              ],
              [
                {
                  text: "⏳ Заявка в резерв",
                  callback_data: `confirm_reserve:${matched.id}`,
                },
              ],
              [
                {
                  text: "❌ Ошибка в данных",
                  callback_data: `wrong_data:${matched.id}`,
                },
              ],
            ],
          },
        });
      }
    }

    // 2. ОБРАБОТКА НАЖАТИЙ НА INLINE-КНОПКИ ПОДТВЕРЖДЕНИЯ
    if (update.callback_query) {
      const cb = update.callback_query;
      const chatId = cb.message.chat.id;
      const messageId = cb.message.message_id;
      const username = cb.from.username ? `@${cb.from.username.toLowerCase()}` : "";
      const [action, participantId] = (cb.data || "").split(":");

      await sendTg("answerCallbackQuery", { callback_query_id: cb.id });

      const docUrl = `${baseUrl}/participants/${participantId}`;
      const pRes = await fetch(docUrl, { headers });
      if (!pRes.ok) {
        await sendTg("sendMessage", {
          chat_id: chatId,
          text: "⚠️ Заявка не найдена или уже была удалена организатором.",
          reply_markup: MAIN_MENU_KEYBOARD,
        });
        return { statusCode: 200, body: "OK" };
      }

      const player = parseDoc(await pRes.json());
      const tRes = await fetch(`${baseUrl}/tournaments/${player.tournamentId}`, { headers });
      const tourney = tRes.ok ? parseDoc(await tRes.json()) : null;

      if (!tourney || (tourney.status && tourney.status !== "open")) {
        await sendTg("editMessageText", {
          chat_id: chatId,
          message_id: messageId,
          text: "⚠️ Регистрация на этот турнир уже закрыта или турнир завершён.",
        });
        return { statusCode: 200, body: "OK" };
      }

      if (action === "wrong_data") {
        await sendTg("editMessageText", {
          chat_id: chatId,
          message_id: messageId,
          text:
            `❌ <b>Подтверждение отменено.</b>\n\n` +
            `Если в нике, Game ID или выборе турнира допущена ошибка — подай заявку на сайте заново с верными данными и снова напиши боту.`,
          parse_mode: "HTML",
        });
        return { statusCode: 200, body: "OK" };
      }

      const isReserve = action === "confirm_reserve";
      const tgStatus = isReserve ? "reserve" : "main";
      const statusLabel = isReserve ? "⏳ Резерв" : "✅ Основной состав";

      const updateMask = [
        "confirmed",
        "tgStatus",
        "tgChatId",
        "tgVerifiedUser",
        "reminded",
      ]
        .map((f) => `updateMask.fieldPaths=${f}`)
        .join("&");

      await fetch(`${docUrl}?${updateMask}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          fields: {
            confirmed: { booleanValue: true },
            tgStatus: { stringValue: tgStatus },
            tgChatId: { stringValue: String(chatId) },
            tgVerifiedUser: { stringValue: username || `ID:${cb.from.id}` },
            reminded: { booleanValue: false },
          },
        }),
      });

      await sendTg("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text:
          `${isReserve ? "⏳" : "✅"} <b>Участие подтверждено (${statusLabel})!</b>\n\n` +
          `Игрок: <b>${player.nickname}</b> (<code>${player.gameId}</code>)\n` +
          `Турнир: <b>${tourney.title}</b>\n\n` +
          `Заявка передана организатору <b>Voicebringer</b>. За 45 минут до старта я пришлю напоминание сюда, а сетку можно смотреть на сайте: ${SITE_URL}`,
        parse_mode: "HTML",
      });

      await sendTg("sendMessage", {
        chat_id: chatId,
        text: "Меню управления турниром готово:",
        reply_markup: MAIN_MENU_KEYBOARD,
      });

      const adminChatId = process.env.ADMIN_CHAT_ID;
      if (adminChatId) {
        await sendTg("sendMessage", {
          chat_id: adminChatId,
          text:
            `🔔 <b>Новая подтверждённая заявка!</b>\n\n` +
            `• <b>Турнир:</b> ${tourney.title}\n` +
            `• <b>Игрок:</b> ${player.nickname} (<code>${player.gameId}</code>)\n` +
            `• <b>Telegram:</b> ${username || `ID:${cb.from.id}`}\n` +
            `• <b>Формат:</b> ${statusLabel}\n\n` +
            `Загляни в админку на сайте, чтобы одобрить игрока и распределить в лобби.`,
          parse_mode: "HTML",
        });
      }
    }

    return { statusCode: 200, body: "OK" };
  } catch (err) {
    console.error("Bot error:", err);
    return { statusCode: 200, body: "Handled error" };
  }
};
