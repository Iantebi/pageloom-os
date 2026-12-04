# בקשת אישור — פיילוט Client Portal (שלב E): פרויקט GCP נפרד

> סטטוס: **בקשה בלבד. לא נוצר שום משאב ולא בוצעה שום פעולה בענן.** מוכן לאישור שלב-אחר-שלב.
> תאריך: 2026-12-03 · בסיס: `PLAN.md` (סעיפים 1–4 אושרו), `INDEPENDENCE-PROOF.md`.

## 1. מה מבקשים
ליצור **פרויקט Google Cloud/Firebase חדש ונפרד** (`pageloom-portal-*`) לפיילוט מבוקר של 1–2 לקוחות (דמה → לקוח ידידותי), לצד התשתית הקיימת. **אין שימוש ב-`pageloom-os-production` ואין שינוי בו.**

## 2. מה כבר מוכן (אומת מקומית, 82/82 בדיקות)
בידוד Tenant, הרשאות, תוכן/פרסום/גרסאות, צינור תמונות, ממשק עברית RTL, הגבלת קצב, מדיניות MFA בשרת, הזמנות, פתיחת לקוח אוטומטית, גיבוי/שחזור לקוח יחיד, בונה אתר סטטי, הוכחת עצמאות מ-Base44.

## 3. מה חייב להיבנות לפני/במהלך הפיילוט (קוד, ללא עלות ענן)
| # | פריט | למה |
|---|---|---|
| 1 | כניסה אמיתית: Firebase SDK בדפדפן + רישום MFA (TOTP) + הודעה למנהל ללא MFA | היום הכניסה היא מסלול אמולטור בלבד |
| 2 | מתאמי אחסון GCS (Quarantine/Clean/Published/Backup) במקום זיכרון | מעבר לאחסון אמיתי |
| 3 | Job סריקה: ClamAV ב-Cloud Run Job + בדיקת EICAR אמיתית | ההגנה מקבצים זדוניים |
| 4 | גיבוי `members` ו-Auth (`auth:export`) + נוהל שחזור | פער שנמצא בהוכחת העצמאות |
| 5 | שליחת הזמנה במייל (ספק מייל, סוד ב-Secret Manager) | הזמנת לקוח אמיתית |
| 6 | CI: בדיקות + `clean-room` + סריקת סודות/תלויות כחסם merge | אכיפה |
| 7 | שער מחיקה (Purge מושהה 24ש׳) והתראות קריטיות | הגנה מפעולות הרסניות |

## 4. משאבים מבוקשים (לפי שלבים, כל אחד באישור נפרד)

| שלב | פעולה | מה נוצר | עלות צפויה* | הפיך? |
|---|---|---|---|---|
| **E0** | יצירת פרויקט + חיבור חשבון חיוב + **תקציב והתראות** (50/80/100%) + מתג הפסקת חיוב | פרויקט ריק | 0 | כן (מחיקת פרויקט, 30 יום שחזור) |
| **E1** | הפעלת Firestore (Native, `europe-west1`, delete-protection, PITR), Auth + Identity Platform (MFA TOTP), App Check (ניטור) | מסד נתונים, משתמשים | ~0–2$/חודש בפיילוט | חלקית (נתונים) |
| **E2** | 4 דליי Storage (quarantine, clean, published, backup), Public Access Prevention, Versioning; ל-published גישה ציבורית מוגבלת לקריאה בלבד | אחסון | ~0–1$/חודש | כן |
| **E3** | Cloud Run (API + Job סריקה), Hosting (`portal.…` בדומיין זמני `*.web.app` — **ללא DNS**), Secret Manager | שירותי ריצה | ~0–3$/חודש (scale-to-zero) | כן |
| **E4** | **פרויקט גיבוי נפרד** + דלי גיבוי עם Retention, חשבון שירות גיבוי ללא הרשאת שחזור, התראות Monitoring | גיבוי חוצה-פרויקט | ~0–1$/חודש | Retention נעול = **בלתי הפיך** (החלטה נפרדת) |
| **E5** | CI/CD ב-GitHub (OIDC ל-GCP, ללא מפתחות) | אוטומציה | 0 | כן |

\*הערכות מבניות לפיילוט (1–2 לקוחות), **לאימות במחשבון התמחור לפני אישור E0**. סה"כ משוער: ~2–8$/חודש. אין התחייבות כספית; התקרה נקבעת בתקציב (ס׳ 6).

## 5. חשבונות שירות (Least Privilege, ללא מפתחות מורדים)
`portal-api` (Firestore+Storage לפי דלי), `portal-scan` (קריאה מ-quarantine, כתיבה ל-clean בלבד), `portal-publish` (כתיבה ל-published), `portal-backup` (כתיבה לדלי גיבוי; **ללא** הרשאת שחזור), `ci-deployer` (OIDC, פריסה בלבד). חשבון Owner של אפליקציה **אינו** בעל תפקיד IAM; בעלי GCP הם חשבונות נפרדים עם MFA חומרתי + break-glass מתועד.

## 6. מה לא ייגע / גבולות
- לא נוגעים: `pageloom-os-production`, אתר השיווק, `clients.pageloom.co.il`, לידים/HubSpot, גיבויי ה-OS הקיימים.
- **ללא DNS** ו-**ללא נתוני לקוח אמיתיים** עד ביקורת אבטחה בלתי-תלויה.
- אין מחיקת משאבים קיימים; אין שינוי IAM בפרויקטים קיימים.
- מקסימום חיוב: תקציב הפיילוט (ס׳ 7) עם התראה במייל; חריגה ← עצירה ובדיקה, לא הרחבה אוטומטית.

## 6. תוכנית ביטול (Rollback)
כל שלב מתועד בסקריפט הפיך; ביטול פיילוט = השבתת Cloud Run/Hosting, מחיקת הפרויקט (שחזור 30 יום), הפרויקט הקיים לא מושפע. נתוני דמה בלבד — אין אובדן עסקי.

## 7. החלטות שנדרשות ממך (טרם E0)
1. **חשבון חיוב** לשימוש + בעל החשבון.
2. **תקרת תקציב חודשית** (הצעה: 20$ עם התראות 50/80/100%).
3. **מזהה פרויקט** (הצעה: `pageloom-portal-pilot`) ופרויקט גיבוי (`pageloom-portal-backup`).
4. **אזור:** `europe-west1` (תואם לתשתית הקיימת) — אישור, או חלופה.
5. **Identity Platform** (שדרוג בתשלום לפי שימוש מעל המכסה החינמית) — כן/לא; בלעדיו אין MFA.
6. **Retention נעול** ל-Audit/גיבוי: כן/לא ומשך (הצעה: 90 יום) — בלתי הפיך.
7. **ספק מייל** להזמנות.
8. **commit מקומי** של העבודה בענף `feat/client-panel-20261203` (ללא push) לפני תחילת תשתית?
9. **פרטי תמיכה** (כתובת/טופס) לכפתור "פנייה לתמיכה".
10. ספק וזמן לביקורת אבטחה בלתי-תלויה (לפני לקוח אמיתי).

## 8. נוסחי אישור (לפי CLAUDE.md — אישור טרי וספציפי בכל שלב)
אישור **לא עובר** משלב לשלב ולא נגזר מ"המשך". לדוגמה:
- `APPROVE PORTAL PILOT: E0 PROJECT + BUDGET (billing=<id>, cap=<$>, project=<id>)`
- `APPROVE PORTAL PILOT: E1 FIRESTORE + AUTH`
- `APPROVE PORTAL PILOT: E2 STORAGE BUCKETS`
- `APPROVE PORTAL PILOT: E3 CLOUD RUN + HOSTING`
- `APPROVE PORTAL PILOT: E4 BACKUP PROJECT`
- `APPROVE PORTAL PILOT: E5 CI`

לפני כל שלב אציג את הפקודות המדויקות ואמתין לאישור. אין שום פעולה בענן לפני E0.

---

## 9. עדכון: מה מתוך סעיף 3 הושלם בקוד (2026-12-03, 94 בדיקות עוברות)

| # | פריט | סטטוס |
|---|---|---|
| 1 | כניסה אמיתית (Firebase SDK, ארוז מקומית, טוקנים בזיכרון בלבד), שכחתי סיסמה, הרשמה מהזמנה, מסכי MFA (כניסה ורישום) | 🟢 כניסה בסיסמה אומתה בדפדפן מול אמולטור. 🟡 **TOTP לא נבדק** — אמולטור ה-Auth דוחה `mfaEnrollment:start` (400). דורש Identity Platform אמיתי (E1). |
| 4 | גיבוי ושחזור חברות + זהויות Auth (ללא hash סיסמאות וללא סודות MFA; שחזור רק יוצר ולא דורס) | 🟢 |
| 6 | CI: תבנית `portal/ci/portal-ci.yml` (פעולות מוצמדות ל-SHA, ללא secrets) + סורק סודות | 🟢 תבנית מוכנה. 🟡 **דורשת התקנה ידנית** ב-`.github/workflows/` (הגבלת ה-GitHub App) |
| 2, 3, 5, 7 | GCS, ClamAV, מייל, שער מחיקה והתראות | 🟡 טרם (דורשים תשתית או החלטות) |

---

## 10. החלטת תכנון: חשבון חיוב (נרשם 2026-12-03, מחליף את ההצעה בסעיף 7 פריט 1)

**נבחר:** החשבון העסקי **הקיים** לחיוב, עם **פרויקט נפרד** לפיילוט (`pageloom-portal-pilot`, ובהמשך `pageloom-portal-backup`), מופרד מ-`pageloom-os-production`.
זו בחירת תכנון בלבד. **אין בכך אישור E0** ולא בוצעה שום פעולה בענן. E0 ידרוש אישור נפרד ועדכני.

השלכות:
1. **מכסות חינמיות משותפות** (Cloud Run, Secret Manager, Scheduler, Artifact Registry): חלקן כבר תפוסות בחשבון (למשל 2 משימות Scheduler). לכן באומדן יש להשתמש בתרחיש **"בסיס"** (1.69 ₪ ללא פעילות, 2.65 ₪ עם 3 לקוחות), ולא בתרחיש "נמוך".
2. **מטבע החשבון הקיים אינו ידוע לי.** תקציב נקבע במטבע החשבון. יש לברר לפני E0; אם החשבון ב-USD, התקרה המקבילה היא כ-$11 (≈35 ₪).
3. **סינון התקציב לפרויקט הפיילוט בלבד**, כדי שהתראות הפיילוט לא יתערבבו בעלויות של `pageloom-os-production`. ייתכן שיהיה צורך בתקציב נוסף לחשבון כולו.
4. **סיכון משותף:** כשל תשלום או השעיית החשבון ישפיעו גם על `pageloom-os-production` ועל הגיבויים הקיימים שלו, ולהפך. זהו הפער העיקרי מול חשבון נפרד.
5. נדרש לוודא שהמשתמש המאשר הוא Billing Account Administrator של החשבון הקיים (ושגם החשבון השני של הבעלים).

מה שאני צריך לפני שאנסח את E0: **מזהה חשבון החיוב, המטבע שלו**, ואישור לתקרה ולמזהי הפרויקטים. נוסח E0 נשאר: `APPROVE PORTAL PILOT: E0 PROJECT + BUDGET (billing=<מזהה>, cap=<סכום+מטבע>, project=pageloom-portal-pilot)`.

### 10.1 פרטי חשבון החיוב ותוכנית E0 (נרשם 2026-12-03; **טרם אושר, לא בוצע**)

- חשבון חיוב: `01A8E2-7B52CC-B34876` · מטבע: **₪ (שקלים)** · תקרה מוצעת: **35 ₪ לחודש**, התראות ב-30%, 50%, 80%, 100% ותחזית 100%, מסונן לפרויקט `pageloom-portal-pilot`. (מזהה חשבון חיוב אינו סוד ואינו מעניק גישה.)
- תוכנית E0 (לאימות תחביר מול `--help` לפני הרצה; רק אחרי אישור נפרד):
  1. `gcloud projects create pageloom-portal-pilot --name="PageLoom Portal Pilot" --no-enable-cloud-apis` (ללא Organization; `--no-enable-cloud-apis` מונע הפעלה אוטומטית של cloudapis.googleapis.com — אומת מול עזרת ה-gcloud המקומית)
  2. `gcloud billing projects link pageloom-portal-pilot --billing-account=01A8E2-7B52CC-B34876` (צעד חיבור החיוב)
  3. `gcloud services enable billingbudgets.googleapis.com --project=pageloom-portal-pilot`
  4. `gcloud billing budgets create --billing-account=01A8E2-7B52CC-B34876 --budget-amount=35ILS --filter-projects=projects/pageloom-portal-pilot` + ספי ההתראה
  5. אימות קריאה בלבד: `gcloud billing projects describe`, `gcloud billing budgets list`
- בדיקת הרשאה בקריאה בלבד (2026-12-03, בוצעה): חשבון ה-gcloud הפעיל `pageloom.studio@gmail.com` הוא `roles/billing.admin` של החשבון; גם `iantebi5@gmail.com`. חשבון החיוב `PageLoom` פתוח (open) והמטבע שלו ILS. `pageloom.test@gmail.com` אינו בעל הרשאה (לא נדרש). לפני ההרצה בפועל אאמת מחדש שהחשבון הפעיל לא השתנה.
- ביטול: מחיקת התקציב, `gcloud billing projects unlink`, `gcloud projects delete` (שחזור 30 יום).
- נוסח האישור הנדרש: `APPROVE PORTAL PILOT: E0 PROJECT + BUDGET (billing=01A8E2-7B52CC-B34876, cap=35 ILS, project=pageloom-portal-pilot)`. האישור חל על E0 בלבד.

### 10.2 סטטוס E0: **בוצע** (2026-12-03, באישור `APPROVE PORTAL PILOT: E0 PROJECT + BUDGET`)

- פרויקט `pageloom-portal-pilot` (מספר `727079433907`) נוצר עם `--no-enable-cloud-apis`; הבעלים: `pageloom.studio@gmail.com` (`roles/owner`).
- חיוב מחובר לחשבון `01A8E2-7B52CC-B34876` (`billingEnabled: true`).
- API יחיד מופעל בפרויקט הפיילוט: `billingbudgets.googleapis.com`.
- תקציב `portal-pilot-35ILS` (מזהה `22a2e865-25d8-4fbb-b0c5-057bfac8242d`): 35 ₪ לחודש, מסונן לפרויקט הפיילוט; התראות ב-30%, 50%, 80%, 100% ותחזית 100%. ללא כללי התראה מותאמים, ולכן ברירת המחדל של Google (מייל למנהלי החיוב).
- תקציבים קיימים בחשבון לא שונו (`PageLoom Monthly Budget` 100 ₪, `?50 Monthly Budget Alert` 50 ₪).
- **לא שונה** דבר ב-`pageloom-os-production` (נבדק: Budget API שם נשאר כבוי); לא בוצע שינוי IAM; לא נוצרו שירותים, דליים או משתמשים.
- הערות ביצוע: (1) הפקודה בקונסולת Bash נכשלה מקומית בגלל רווח ב-`--name`, והורצה מחדש ב-PowerShell; (2) gcloud ניסה להשתמש בפרויקט הייצור כ-quota project, ולכן נוסף `--billing-project=pageloom-portal-pilot` לקריאה אחת; (3) יצירת התקציב נדחתה כ-3 דקות עד שהרשאות הפרויקט התפשטו (שלוש ניסיונות).
- E1 ואילך **לא אושרו**.

### 10.3 סטטוס E1 (מצומצם): **בוצע** (2026-12-03, באישור "מאשר E1" לאחר הצגת E1 המצומצם)

- APIs שהופעלו בפרויקט הפיילוט: `firestore`, `firebaserules`, `identitytoolkit`, `firebase`.
- Firestore: `(default)`, **europe-west1 (בלגיה)**, Standard / Native, הגנת מחיקה ו-PITR מופעלים (`freeTier: true`).
- Firebase נוסף לפרויקט; אפליקציית Web `PageLoom Portal` נוצרה (App ID `1:727079433907:web:32480fdd475da4f48e62c6`).
- Identity Platform אותחל (שלב נפרד, הצליח) ואז הוגדר (שלב נפרד): אימייל וסיסמה בלבד; אנונימי וטלפון כבויים; MFA מצב ENABLED עם TOTP בלבד (ללא SMS); מדיניות סיסמה באכיפה (12 תווים, אות גדולה וקטנה וספרה); הגנת הסתרת קיום אימייל מופעלת; הרשמה עצמית פתוחה (נדרשת לזרימת ההזמנה); דומיינים מורשים: `pageloom-portal-pilot.firebaseapp.com`, `pageloom-portal-pilot.web.app` (ללא localhost).
- חוקי Firestore נפרסו מתוך `portal/` בלבד (ruleset `9ff0a3ee-844c-4567-aea5-f589da9df31f`): `allow read, write: if false` לכל הנתיבים. `--dry-run` רץ קודם.
- הערה: תגובת ה-API לעדכון ההגדרות כללה את `hashConfig` (פרמטרי גיבוב הסיסמאות של הפרויקט) ונדפסה לפלט הסשן. לא נשמרה בקבצים; לטפל בפלט כרגיש.
- **לא בוצע:** E1-LIVE (בדיקה חיה, חשבון שירות), App Check, Hosting, Cloud Run, דליי אחסון, גיבויים, חשבונות שירות. לא נוצרו משתמשים או נתונים. `pageloom-os-production` לא שונה.

### 10.4 סטטוס E1-LIVE: **בוצע** (2026-12-03, באישור `APPROVE PORTAL PILOT: E1-LIVE LIMITED CHECK`)

- **תוצאה: 12 מתוך 12 בדיקות עברו** מול Identity Platform ו-Firestore האמיתיים של `pageloom-portal-pilot` (הרצה שנייה; ראו "הרצה ראשונה" למטה).
  - MFA: מנהל ובעלים ללא גורם שני נדחים (403 `MFA_REQUIRED`); רישום TOTP אמיתי; אחרי רישום סיסמה בלבד אינה מחזירה טוקן; קוד שגוי נדחה; קוד נכון מחזיר טוקן עם `sign_in_second_factor: "totp"`; לקוחות פטורים.
  - הפרדת לקוחות (3 לקוחות דמה): לקוח A לא קורא/כותב/מפרסם/משחזר/מקפיא/רואה יומן של לקוח B ואינו רואה את מחרוזת הסימון; מזהה לקוח מוסתר בגוף/Header/Query מתעלמים ממנו; "לקוח אחר" ו"לקוח לא קיים" זהים; `/api/me` ותחום מנהל/בעלים נכונים; גישה ישירה ל-Firestore עם טוקן לקוח נדחית (403) על ידי החוקים שנפרסו.
  - ביטול התחברות: טוקן שהונפק לפני `revokeRefreshTokens` נדחה (`auth/id-token-revoked`), כולל טוקן מנהל עם גורם שני; כניסה חדשה עובדת; טוקן של חשבון מושבת נדחה (`auth/user-disabled`); החלפת refresh token שבוטל נדחתה.
- **הרצה ראשונה:** 2 מתוך 12 עברו, ואז כשלי רשת ("fetch failed") אחרי המתנה סרק של ~30 שנ׳ לחלון TOTP הבא, והניקוי נתקע ונעצר בשקט (הנתונים נשארו). סיבת השורש **לא הוכחה**. בוצע ניקוי ידני-מוגבל במצב `--cleanup-run` (לפי קידומת ההרצה בלבד, באותה זהות מוגבלת), ובדיקה בלתי-תלויה אישרה שהמסד ריק. נוספו: ביטול ההמתנה (קוד חלון הבא), אבחון שגיאות רשת, תזמון לכל בדיקה, ושחזור manifest לריצה שהופסקה. ההרצה השנייה (בלי המתנה) עברה כולה.
- **הרשאות זמניות הוסרו:** 3 קשירות פרויקט, חשבון השירות `portal-livecheck` (ועימו הקשירה עליו), התפקיד המותאם, קובץ ההתחברות המבודד, ו-API-ים `iam` ו-`iamcredentials` בפרויקט הפיילוט. אומת: אין קשירה לשם, רק חשבון השירות של Firebase קיים, אין תפקיד מותאם, 0 משתמשי Auth, אין אוספי Firestore.
- **לא השתנה:** חיבור החיוב והתקציב; `pageloom-os-production` (יומן הביקורת שם: 0 שינויי הפעלה/IAM ב-2 הימים האחרונים; `iamcredentials` מופעל שם מוקדם יותר מ-30 יום, לא על ידינו).
- **הערות:** (1) Firebase הוסיף ב-E1 קבוצת API ברירת מחדל (storage, bigquery, firebasehosting ועוד) וחשבון שירות `firebase-adminsdk-fbsvc`; (2) מפתח ה-API הציבורי של אפליקציית ה-Web הודפס פעם אחת בפלט (מזהה ציבורי, לא סוד); (3) ה-grant של OAuth מאחורי קובץ ההתחברות אינו ניתן לביטול נפרד בצד השרת. הקובץ נמחק, והיה רק על מחשב זה.

### 10.5 סטטוס E2: **בוצע** (2026-12-03, באישור "מאשר E2" לאחר הצגת E2 בנוסח המתוקן)

- **שלושה buckets ב-`europe-west1`** (Standard, גישה אחידה ברמת bucket): `pageloom-portal-pilot-quarantine` (חסימת גישה ציבורית נאכפת, soft-delete כבוי, מחיקה אחרי יום, CORS ל-PUT מ-`*.web.app`/`*.firebaseapp.com` של הפרויקט), `pageloom-portal-pilot-clean` (חסימה נאכפת, גרסאות, מחיקת גרסאות ישנות אחרי 90 יום), `pageloom-portal-pilot-published` (ללא חסימה, גרסאות, אותו lifecycle). bucket הגיבוי אינו חלק מ-E2 (E4, פרויקט נפרד).
- **חשבונות שירות (ללא מפתחות) והרשאות ברמת bucket בלבד:** `portal-api`: quarantine `objectCreator`, clean `objectViewer`, published `objectUser`, וחתימה כעצמו (`serviceAccountTokenCreator` על החשבון עצמו). `portal-scan`: quarantine `objectUser`, clean `objectCreator`. הציבור (`allUsers`): published בלבד, **`roles/storage.legacyObjectReader`** (תיקון: `objectViewer` כולל `storage.objects.list` ולכן היה חושף רשימת קבצים). אין שום תפקיד ברמת הפרויקט לחשבונות אלה.
- **אומת (קריאה בלבד):** תצורת ה-buckets תואמת; מדיניות ה-IAM זהה בדיוק למטריצה (ללא קשירות לא צפויות; `allUsers` רק ב-published); בדיקה אנונימית: רשימת אובייקטים ב-quarantine/clean/published נדחית (401/403); קריאת אובייקט חסר ב-quarantine/clean ← 403, ב-published ← 404 (הנתיב קריא); `testIamPermissions` אנונימי ב-published מחזיר **רק** `storage.objects.get`.
- **לא השתנה:** `pageloom-os-production` (0 אירועי הפעלה/IAM/bucket ב-24 שעות); חיבור החיוב והתקציב; Auth ו-Firestore ריקים.
- **הערה:** `iam` ו-`iamcredentials` נשארו מופעלים בפרויקט (נדרשים לחשבונות השירות ולחתימה; בלי עלות).
- **לא בוצע:** E2-LIVE (בדיקה חיה: העלאה חתומה, אכיפת גודל, בידוד בין לקוחות בקבצים), קוד מתאם GCS והחתימה, Cloud Run, ClamAV, גיבוי. לא הועלה אף קובץ.

### 10.6 סטטוס E2-LIVE: **בוצע** (2026-12-03, באישור "מאשר E2-LIVE")

- **תוצאה:** 19 מתוך 19 בדיקות עברו בהרצה האחרונה (run `4dbc8518d9`): העלאה חתומה (A1–A10), הפרדת לקוחות בקבצים (C1–C3), גישה ישירה (B1–B3), גבולות חשבונות השירות (D1–D3).
- **נצפה בפועל (HTTP):** גוף גדול מההצהרה ב-1 בייט (וגם 5 MiB+1) → 400 `EntityTooLarge`; גוף ריק → 400 `EntityTooSmall`; הסרת/הרחבת טווח או שינוי סוג תוכן → 400/403; העלאה שנייה לאותו slot → 412; נתיב אחר → 403 `SignatureDoesNotMatch`; GET עם כתובת PUT → 400; כתובת שפגה → 400 `ExpiredToken`; גישה אנונימית ל-quarantine/clean: GET 403, LIST 401; רשימת published אנונימית: 401/403.
- **ריצות קודמות (לא נספרות):** 3 ריצות נעצרו/נכשלו בגלל באגים בקוד הבדיקה עצמו (זיהוי החותם, כתובת ה-IAM של החתימה, כותרת ההרשאה של הספרייה הישנה); ב-A7 ציפיית הבדיקה הייתה צרה מדי (401/403) והורחבה לכל 4xx, כי ה-400 שנצפה הוא דחייה. אחרי כל ריצה בוצע ניקוי מלא ומאומת.
- **ניקוי והסרה:** כל גרסאות האובייקטים נמחקו (0 בשלושת ה-buckets), Firestore ו-Auth ריקים. הוסרו: 3 קשירות פרויקט, 3 קשירות `objectUser` ב-buckets, tokenCreator על portal-api ו-portal-scan, חשבון השירות `portal-livecheck`, התפקיד המותאם, תיקיית ההתחברות המבודדת. מאומת בקריאה בלבד: אין "livecheck" בשום מדיניות; חשבונות שירות: portal-api, portal-scan, firebase-adminsdk-fbsvc.
- **הערות:** (1) כרגע `finalize` רץ ב-API בזהות אחת; פיצול IAM אמיתי (סריקה בזהות portal-scan) דורש Job נפרד ב-E3 (הבדיקה ניתבה לפי זהות). (2) אובייקטים שנמחקו ב-clean/published נשארים ב-soft-delete 7 ימים. (3) לא בוצע: E3 (Cloud Run, ClamAV, פריסת API), E4 (גיבוי).

### 10.7 סטטוס E3: **בוצע** (2026-12-03/04, E3-A, E3-B ו-E3-C באישורים נפרדים)

- **E3-A (בנייה בלבד):** הופעלו `artifactregistry` ו-`cloudbuild`; נוצרו מאגר Docker `portal` ב-`europe-west1` (ניקוי: 3 גרסאות אחרונות, מחיקה אחרי 30 יום), bucket `pageloom-portal-pilot-build` (מחיקה אחרי יום, חסימת גישה ציבורית) וחשבון `portal-build`. הבנייה הצליחה רק בניסיון הרביעי (לוגים: נדרש `legacyBucketWriter` על ה-bucket; clamd: הוסר socket מקומי; `tsx` הותקן גלובלית בגרסה מוצמדת). הבדיקה העצמית בתוך הבנייה: קובץ תקין → clean, EICAR → infected. תמונות: `portal-scan:e3a-1` (`sha256:d652ec29…`), `portal-api:e3b-1` (`sha256:4565a281…`, כולל קבצי ה-SPA שהיו חסרים בתמונה הראשונה).
- **E3-B (פריסה):** הופעל `run`. `portal-scan` פרטי (2 GiB, min 0/max 2, חשבון `portal-scan`, `run.invoker` רק ל-`portal-api`); `portal-api` ציבורי (`allUsers` invoker; אימות בקוד). ל-`portal-api` נוספו `datastore.user` ותפקיד `portalApiAuth` (`firebaseauth.users.get/create/update`). Hosting: כל הנתיבים מנותבים ל-`portal-api` ב-`pageloom-portal-pilot.web.app`. הוסר `roles/editor` מחשבון ה-Compute הברירת-מחדל שנוצר אוטומטית (בהחלטתך).
- **E3-C (בדיקה חיה דרך `web.app`, ריצה `e154c64783`):** 16 עברו, 0 נכשלו, 1 לא נבדקה.
  - עבר: כניסה ו-MFA, ביטול סשנים, העלאה חתומה + CORS, סריקה ועיבוד ל-clean, EICAR גולמי נדחה, מגבלת 5 MiB, בידוד בין לקוחות, שירות הסריקה פרטי (אנונימי וטוקן של חשבון אחר → 403), fail-closed אמיתי (הסרת invoker → `scan_failed`, אחרי החזרה → clean), `PORTAL_TRUST_PROXY=2` נכון (מונה ה-IP לא ניתן לזיוף).
  - **לא נבדק (H1):** גיבוי חשבונות (500 בלי דליפת פרטים): אזור הגיבוי לא קיים עד E4, ולכן `users.create/update` של `portalApiAuth` לא נוסו; `users.get` נוסתה בכל בקשה.
  - **ממצאים:** (1) PNG עם זנב EICAR לא סומן ע״י ClamAV; ההגנה היא הקידוד מחדש ל-WebP (נבדק שהמטען נעלם). EICAR שלם נעצר בבדיקת סוג הקובץ, לפני הסורק. (2) שינוי IAM ב-Cloud Run נכנס לתוקף אחרי כדקה וחצי: 6 ניסיונות עובדו כ-clean לפני ה-`scan_failed`. (3) cold start: `finalize` ראשון ~16.6 שנ׳, חם ~1.1 שנ׳ (timeout 120 שנ׳). (4) יצירת ה-clean ע״י `portal-scan` נשענת על מטריצת E2, ולא נבדקה בנפרד.
- **ניקוי ואימות:** נמחקו 11 אובייקטים (כל הגרסאות), 4 משתמשים, 2 tenants, 4 חברויות, audit ומוני rate limit. הוסרו `portal-livecheck`, שני התפקידים המותאמים, הקשירות על הפרויקט, הדליים ושירות הסריקה, ותיקיית ההתחברות המבודדת. אומת: 0 אובייקטים, 0 משתמשי Auth, אין אוספי Firestore, אין "livecheck" באף מדיניות.
- **נשאר פתוח:** `portal-build`, הרשאותיו ו-bucket הבנייה (E3-A) לניקוי בסיום; `allUsers` על `portal-api` (גם `run.app` ישיר, ללא WAF); אזהרות `EBADENGINE` (חבילות Firebase של הלקוח מבקשות Node 24); אזור הגיבוי ו-E4.
- **לא בוצע:** E4 (גיבוי), E5 (CI/CD), DNS/דומיין אמיתי. לא נגעתי בפרויקט `pageloom-os-production`.

### 10.8 E4-1: פרויקט גיבוי, שמירה ללא נעילה (בוצע 2026-12-03/04, בדיקה חיה: חלקית)

- **נוצר:** פרויקט `pageloom-portal-backup` (מספר 642158234912), מקושר לחשבון החיוב עם תקציב 35 ש״ח (`portal-backup-35ILS`) ו-lien נגד מחיקה. Bucket `pageloom-portal-backup-data` (europe-west1): UBLA, מניעת גישה ציבורית, versioning, soft-delete 7 ימים, **retention 14 ימים לא נעול**, מחזור חיים: גרסאות לא-עדכניות נמחקות אחרי 45 ימים. `portal-api` קיבל `objectCreator` + `objectViewer` על ה-bucket הזה בלבד (מוסיף וקורא; לא מוחק ולא דורס).
- **קוד:** אזור `backup` נוסף ל-`GcsStore` של ה-API בלבד (לא לשירות הסריקה). תמונות `portal-api:e4-1` ו-`e4-2`; רוויזיות `portal-api-00003-skx` ו-`portal-api-00004-8xl` (הרוויזיה השנייה נדרשה לתיקון ב-`authorize`, ראו ממצא 1). 190 בדיקות מקומיות עוברות.
- **בדיקה חיה (`live/e4-run.ts`, דרך `web.app`, נתוני דמה):** ריצה 2 (`f58895e263`): 7 עברו, 2 נכשלו. עברו: גיבוי tenant (201, האובייקט ב-bucket הגיבוי, בלי tenant אחר), סירוב ל-client/admin/אנונימי בכל נתיבי הגיבוי והשחזור, שחזור בין tenants נדחה (404) ו-ids שגויים (400), גיבוי חשבונות בלי hash/salt/סודות MFA, שחזור חשבונות (משתמש שנמחק חזר עם אותו uid וללא סיסמה, חברות שצומצמה לא נדרסה, משתמש קיים לא שונה: זה גם הוכיח ש-`users.create` של `portalApiAuth` עובד), `portal-api` (בהתחזות) מוסיף אובייקט אבל לא מוחק, לא דורס, לא משנה versioning/retention/IAM של ה-bucket; גם `portal-livecheck` לא יכול למחוק.
- **נכשל (ממצא 2, פתוח):** שחזור tenant (B3, B4) מחזיר 500. סיבה (מאומתת מ-IAM): `portal-api` הוא רק `objectViewer` על `clean` (בכוונה: רק שירות הסריקה כותב ל-clean), ושחזור מחזיר גם מדיה ל-`clean`. **לא נבדק לכן:** שחזור מלא של tenant עם hash זהה, וגיבוי-לפני-שחזור (pre-restore) בפריסה. נבדקו מקומית (emulator).
- **ממצא 1 (תוקן ופרוס):** `authorize` החזיר 404 לשחזור tenant שהמסמך שלו נמחק לגמרי, כלומר בדיוק מקרה האסון. כעת `backup.restore` (בעלים בלבד) לא דורש קיום המסמך; `restoreTenant` דוחה מזהים שמורים (`_accounts`). נוסף מבחן מקומי.
- **ממצא 3 (קוד, טרם תוקן):** `restoreTenant` מוחק את ה-Firestore של ה-tenant לפני כתיבת המדיה, ולכן כשל באמצע משאיר tenant מחוק למחצה (כשהיה קיים, יש גיבוי pre-restore). מומלץ לכתוב מדיה קודם.
- **ניקוי והסרה:** נמחקו אובייקטי הריצות בשלושת ה-buckets, משתמשים, tenants, חברויות, audit ומוני rate limit (`problems: none`). הוסרו כל הקשירות הזמניות (פרויקט, 3 buckets, bucket הגיבוי, tokenCreator על `portal-api` ועל החשבון), `portal-livecheck`, התפקיד `portalLiveCheckAuth_e4` ותיקיית ההתחברות. מאומת בקריאה בלבד: אין "livecheck" באף מדיניות.
- **נשאר:** אובייקטי גיבוי של הריצות (דמה) ב-bucket הגיבוי עד שה-retention (14 ימים) יפוג: ריצה 1 `03ba3402c7`, ריצה 2 `f58895e263`, כולל `_accounts/*`. אין נעילת retention. נשארו גם שאריות E3-A (`portal-build`, bucket הבנייה).
- **לא בוצע:** גיבוי מתוזמן (RPO לא מוגדר), Firestore export/PITR, נעילת retention, E5, DNS. לא נגעתי ב-`pageloom-os-production`.

**תיקון מקומי לממצאים 2 ו-3 (טרם נפרס, טרם נבדק בפיילוט):** `restoreTenant` נכתב מחדש. (1) מאמת את כל הגיבוי לפני כתיבה כלשהי (שמות אובייקטים, זונה, JSON תקין). (2) לוקח גיבוי pre-restore. (3) תמונות `clean` חסרות נכתבות ל-`quarantine` ועוברות את אותו שלב סריקה וקידוד מחדש של כל העלאה (`processor`); רק הוא כותב ל-`clean`, ו-`portal-api` נשאר `objectViewer` בלבד שם. מדיה שכבר קיימת לא נדרסת. תמונות published מועתקות מהעותק ה-clean (לא מהגיבוי); קובצי JSON של published נלקחים מהגיבוי. (4) רק אז נמחק ונטען ה-Firestore. כשל בשלבים 1-3 (למשל סורק לא זמין → 502 `RESTORE_MEDIA_UNAVAILABLE`, תמונה נדחתה → 409 `RESTORE_MEDIA_REJECTED`) משאיר את ה-tenant הקיים כפי שהיה. תוצאה: בתים של תמונות משוחזרות עשויים להיות שונים מהמקור (קידוד מחדש); גודל בפיקסלים, שמות, מסמכי Firestore וקובצי JSON זהים. נבדק באמולטור (`test/restore-media.test.ts`, 195 בדיקות עוברות). `live/e4-checks.ts` עודכן בהתאם.
**נדרש לפריסה ולבדיקה חוזרת בפיילוט:** אישור חדש לבנייה ופריסה של `portal-api` (תמונה `e4-3`), ולהקמה זמנית מחדש של `portal-livecheck` (אותה חבילה כמו ב-E4-1, כולל התחזות ל-`portal-api`) והתחברות מבודדת; שום שינוי הרשאות קבוע.

### 10.9 E4-3: בדיקה חוזרת של שחזור בפיילוט (בוצע 2026-12-04, **9 עברו, 0 נכשלו**)

- **פריסה:** `portal-api:e4-3` (קומיט `466b0b9`, Cloud Build `4df5ea9e`), רוויזיה `portal-api-00005-wfk`, 100% תעבורה. `portal-api` נשאר `objectViewer` בלבד ב-`clean`; לא בוצע שינוי הרשאות קבוע.
- **בדיקה חיה (`live/e4-run.ts`, ריצה `c12087fb7b`, דרך `web.app`, נתוני דמה):** S1, B1-B5, C1, C2, D1 עברו. B3 (שחזור tenant שנמחק לגמרי: hashes זהים, tenant אחר לא שונה) ו-B4 (שחזור מעל tenant קיים עם גיבוי pre-restore) שנכשלו ב-E4-1 עוברים כעת. תוצאת B3: `mediaReprocessed 1, publishedImagesWritten 1`. D1: `portal-api` מוסיף וקורא גיבויים אך לא מוחק, לא דורס ולא משנה הגדרות/IAM של ה-bucket.
- **ניקוי:** 14 אובייקטים, 4 משתמשים, 2 tenants, 4 חברויות (`problems: none`). אובייקטי גיבוי של דמה נשארים עד פקיעת ה-retention (14 ימים, לא נעול): ריצות `03ba…`, `f588…`, `c120…` ו-`_accounts`.
- **הסרת גישה זמנית (מאומת):** הוסרו 3 קשירות פרויקט, 3 קשירות bucket, צפייה בדלי הגיבוי, שני `tokenCreator`, `portal-livecheck`, התפקיד `portalLiveCheckAuth_e43`, תיקיית ההתחברות, ו-API-ים `iam`/`iamcredentials`. אין "livecheck" באף מדיניות; נשארו רק חשבונות השירות הקבועים וה-role `portalApiAuth`.
- לא נגעתי ב-`pageloom-os-production`. ללא push, merge או DNS.
