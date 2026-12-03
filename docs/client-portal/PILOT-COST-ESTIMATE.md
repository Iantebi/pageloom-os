# אומדן עלות פיילוט Client Portal (בשקלים)

> חישוב בלבד, 2026-12-03. לא הוקם שום משאב ולא חובר חיוב. מבוסס על עמודי המחירים הרשמיים של Google (נקראו בדפדפן, כי הטבלאות נטענות ב-JavaScript) ועל התכנון ב-`PILOT-APPROVAL-REQUEST.md`.
> שער: **3.2580 ₪ לדולר** (בנק ישראל, "Up-to-date as of 02/12" — השנה אינה מוצגת בעמוד ופורשה כ-2026).

## 1. סיכום

| תרחיש | נמוך | **בסיס** | גבוה |
|---|---|---|---|
| חודש ללא פעילות | 7 ₪ ($2.21) | **14 ₪ ($4.32)** | 29 ₪ ($8.96) |
| חודש עם 3 לקוחות בפיילוט | 8 ₪ ($2.30) | **15 ₪ ($4.61)** | 33 ₪ ($10.08) |
| תוספת בגלל 3 לקוחות | 0.3 ₪ | 1 ₪ | 3.6 ₪ |

לפני מע"מ. עם 18%: בסיס ~17 ₪ (ללא פעילות) / ~18 ₪ (3 לקוחות). **מע"מ אינו מאומת** (ס׳ 5).

## 2. עלויות קבועות (גם כשאף אחד לא משתמש) — USD לחודש

| פריט | מחיר רשמי | הנחת חישוב (נמוך / בסיס / גבוה) | נמוך | בסיס | גבוה |
|---|---|---|---|---|---|
| התראות Cloud Monitoring | $0.35 לחודש לכל metric reference בכל מדיניות | 6 / 10 / 20 הפניות | 2.10 | 3.50 | 7.00 |
| Monitoring: נקודות שנשלפו | $0.50 למיליון נקודות | 0.2 / 0.6 / 2 מיליון | 0.10 | 0.30 | 1.00 |
| Secret Manager | 6 גרסאות פעילות חינם לחשבון חיוב; אחר כך $0.06 לגרסה | 0 / 3 / 6 גרסאות מחויבות | 0 | 0.18 | 0.36 |
| Cloud Scheduler | 3 משימות חינם לחשבון חיוב; אחר כך $0.10 למשימה | 0 / 2 / 3 | 0 | 0.20 | 0.30 |
| Artifact Registry | 0.5 GiB חינם לחשבון חיוב; אחר כך $0.000136986 ל-GiB-שעה (≈$0.10 ל-GiB לחודש) | 0 / 1 / 1.5 GiB מחויבים | 0 | 0.10 | 0.15 |
| Firestore: PITR + אחסון | PITR $0.000226027 ל-GiB-שעה (≈$0.165 ל-GiB לחודש, אין מכסה חינמית); אחסון 1 GiB חינם | 0.03 / 0.05 / 0.3 GiB | 0.01 | 0.01 | 0.05 |
| Cloud Storage (קבוע) | Standard $0.020, Nearline $0.010 ל-GiB לחודש (europe-west1) | עשרות MiB | 0.01 | 0.03 | 0.10 |
| **סה״כ** | | | **2.21** | **4.32** | **8.96** |

**אפס עלות כשאין שימוש:** Cloud Run (scale-to-zero, ללא מינימום מופעים), Hosting (עד 10 GB אחסון ו-360 MB ביום), Identity Platform (50,000 משתמשים פעילים חינם; משתמשים לא פעילים נשמרים בחינם), Logging (50 GiB לפרויקט חינם), App Check ("No-cost").

## 3. עלויות לפי שימוש — 3 לקוחות

הנחות: 5 משתמשים (3 לקוחות + בעלים + מנהל), ~7,000 בקשות API בחודש (~6 קריאות ו-3 כתיבות Firestore לבקשה), 24 העלאות תמונה בחודש (סריקה ~90 שניות, 2 vCPU, 4 GiB), ~1 GiB נתונים כולל העתקים וגיבויים, 9,000 צפיות באתרי הלקוחות (~0.2 MB לצפייה).

| פריט | מחיר רשמי | נמוך | בסיס | גבוה |
|---|---|---|---|---|
| Firestore קריאות/כתיבות/מחיקות | $0.033 / $0.099 / $0.011 ל-100,000 (Belgium). חינם ליום: 50,000 קריאות, 20,000 כתיבות, 20,000 מחיקות | 0 | 0 | 0.04 |
| Cloud Run (API) | $0.000024 ל-vCPU-שנייה, $0.0000025 ל-GiB-שנייה, $0.40 למיליון בקשות. חינם בחודש: 180,000 vCPU-שניות, 360,000 GiB-שניות, 2M בקשות | 0 | 0 | 0.03 |
| Cloud Run Job (סריקת ClamAV) | $0.000018 ל-vCPU-שנייה, $0.000002 ל-GiB-שנייה. חינם בחודש: 240,000 vCPU-שניות, 450,000 GiB-שניות | 0 | 0 | 0.10 |
| Cloud Storage: נתונים | כמו ס׳ 2 | 0.01 | 0.03 | 0.10 |
| Cloud Storage: פעולות | Class A $0.005 / Class B $0.0004 לאלף | 0.02 | 0.05 | 0.15 |
| תעבורה לאינטרנט (bucket ציבורי) | $0.12 ל-GiB | 0.06 (0.5 GB) | 0.22 (1.8 GB) | 0.71 (5.9 GB) |
| **סה״כ תוספת** | | **0.09** | **0.30** | **1.12** |

## 4. הנחות והטבות

- המכסות החינמיות של Cloud Run, Secret Manager, Scheduler ו-Artifact Registry הן **לחשבון חיוב**. אם זה אותו חשבון של `pageloom-os-production`, חלק מהמכסות כבר תפוסות (שם 2 משימות Scheduler). לכן בסיס ≠ נמוך.
- לאחסון Cloud Storage יש Always Free רק ב-us-west1/us-central1/us-east1 — אין הנחה ל-europe-west1.
- קרדיט 300$: ללקוחות חדשים של Google Cloud בלבד. הזכאות של החשבון שלך לא ידועה.
- הנחות התחייבות (CUD) לא רלוונטיות לעומס זה.
- עמוד Firebase אינו מציין דמי מינימום לתוכנית Blaze; לא נמצא חיוב על פרויקט פעיל ללא שימוש.

## 5. הסתייגויות

1. **מע"מ לא מאומת.** עמוד המיסים של Google (Israel) מתייחס רק ל-Marketplace. PwC מציין 18% כשיעור הכללי. לבדוק מול רואה החשבון.
2. **מטבע:** חשבון חיוב בישראל יכול להיות ב-₪, ו-Google כותבת ש"prices listed in your currency on Cloud Platform SKUs apply" — המחיר בשקלים עשוי לסטות מדולר × שער. ההפרש אינו ידוע.
3. **מחירי GiB-לחודש** של Firestore, Storage ו-Artifact Registry חושבו מה-SKU לשעה × 730 שעות (בדיקת שפיות: איווה יוצא $0.15 ל-GiB).
4. **ההתראות הן ~80% מהעלות הקבועה.** מספרן הוא המנוף המרכזי.
5. **תעבורה** היא ההערכה הרופפת ביותר (תלויה במספר המבקרים ובשאלה אם האתרים נטענים מה-bucket או דרך Hosting).
6. **לא נכלל:** בדיקות זמינות (uptime checks: $0.30 לאלף הרצות, לא נמצאה מכסה חינמית — בדיקה אחת כל 5 דקות מ-3 מיקומים ≈ $7.8 ≈ 25 ₪ לחודש), ספק המייל להזמנות, ביקורת אבטחה חיצונית, WAF, SMS ל-MFA (לא בשימוש), דקות GitHub Actions, חיוב Cloud Build בכל פריסה (לא נבדק).
7. TOTP כ-MFA: עמוד Identity Platform מפרט חיוב רק לפי הודעות SMS; TOTP אינו שולח הודעה, ולכן לא נמצא לו חיוב (מסקנה, לא ציטוט).

## 6. מקורות

[Firestore](https://cloud.google.com/firestore/pricing) · [Cloud Storage](https://cloud.google.com/storage/pricing) · [Cloud Run](https://cloud.google.com/run/pricing) · [Secret Manager](https://cloud.google.com/secret-manager/pricing) · [Cloud Scheduler](https://cloud.google.com/scheduler/pricing) · [Artifact Registry](https://cloud.google.com/artifact-registry/pricing) · [Monitoring ו-Logging](https://cloud.google.com/products/observability/pricing) · [Identity Platform](https://cloud.google.com/identity-platform/pricing) · [Firebase](https://firebase.google.com/pricing) · [Free Tier](https://cloud.google.com/free) · [שער בנק ישראל](https://www.boi.org.il/en/economic-roles/financial-markets/exchange-rates/) · [מע"מ (PwC)](https://taxsummaries.pwc.com/israel/corporate/other-taxes) · [מיסים ב-Cloud Billing](https://docs.cloud.google.com/billing/docs/resources/vat-overview) · [מטבעות](https://docs.cloud.google.com/billing/docs/resources/currency)

מחירי Google משתנים; לאמת במחשבון התמחור לפני אישור E0.
