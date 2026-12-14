# Hebrew sign-in email templates (prepared 2026-12-14; not applied)

For queue item 2. Wording only; no business identity is invented. The identity service uses its own placeholders (`%DISPLAY_NAME%`, `%LINK%`, `%EMAIL%`, `%APP_NAME%`). The earlier API attempt was refused (`EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED`); apply by one retry through the API, else paste into the console (Authentication, Templates, Hebrew). Check afterwards with one real reset email to the owner. Sender name and reply-to are owner choices (checklist item in `OWNER-QUEUE.md`).

| Template | Subject | Body |
|---|---|---|
| Verify email | אימות כתובת האימייל שלך | שלום %DISPLAY_NAME%,<br>כדי לאמת את כתובת האימייל שלך לחצו על הקישור:<br>%LINK%<br>אם לא ביקשתם זאת, אפשר להתעלם מההודעה. |
| Reset password | איפוס סיסמה | שלום %DISPLAY_NAME%,<br>קיבלנו בקשה לאפס את הסיסמה של %EMAIL%. לבחירת סיסמה חדשה לחצו:<br>%LINK%<br>אם לא ביקשתם זאת, אפשר להתעלם מההודעה והסיסמה תישאר כפי שהיא. |
| Email change | שינוי כתובת האימייל | שלום %DISPLAY_NAME%,<br>כתובת האימייל של החשבון שונתה. אם לא ביצעתם את השינוי, לחצו לביטול:<br>%LINK% |
| Invitation (sent by the Portal's invite link, not by this template) | הזמנה לבדיקת האתר שלכם | See `docs/CUSTOMER-COMMUNICATION-LIBRARY.md`; the owner sends it. |

Rules: no promises about delivery dates, no personal data beyond the name and address already in the message, sign-in and second-factor settings untouched.
