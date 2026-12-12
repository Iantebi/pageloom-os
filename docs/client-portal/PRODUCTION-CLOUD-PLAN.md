# תוכנית פעולות ענן לייצור: Client Portal (בקשת אישור, 2026-12-11)

> **סטטוס: בקשה בלבד. לא נוצר שום משאב, לא בוצעה שום פעולה בענן ולא נגעו ב־`pageloom-os-client-panel` מעבר לקבצים מקומיים.**
> כל שלב דורש אישור טרי וספציפי מהמשתמש בהודעה הנוכחית (כללי CLAUDE.md). אישור של שלב אינו מכסה שלב אחר. אחרי כל שלב אני עוצר, מדווח ומחכה.
> בסיס: `PRODUCTION-READINESS.md`, `PILOT-APPROVAL-REQUEST.md` (מבנה E0–E5 שאושר ונוסה בפיילוט), `PILOT-COST-ESTIMATE.md`.
> שמות פרויקטים, תקרות וסכומים להלן הצעה בלבד, והם מחכים להחלטה (סעיף 1).

## 0. עקרונות
- **פרויקט חדש ונפרד.** הפורטל לא רץ ב־`pageloom-os-production` ולא ב־`pageloom-portal-pilot` (הפיילוט נשאר לבדיקות ולחזרות). אין שינוי IAM בפרויקטים קיימים.
- **הרשאות מינימום, ללא מפתחות מורדים.** חשבונות שירות נפרדים לכל תפקיד: `portal-api`, `portal-scan`, `portal-build` (כמו בפיילוט). אין שימוש באסימון Owner לאוטומציה.
- **כל שלב הפיך או מתועד כבלתי הפיך.** שלב שאינו הפיך מסומן, ודורש אישור נפרד לפרט הבלתי הפיך.
- **נתוני אמת רק אחרי תרגול מלא עם לקוח דמה** באותו פרויקט (שלב P7), כולל ניקוי מאומת.
- **מה שכבר מוכן ולא ייבנה מחדש:** Dockerfiles, `cloudbuild-*.yaml`, מדיניות מחזור חיים לדליים (`portal/deploy/`), סקריפטי בדיקה חיה וניקוי (`portal/live/`), כלי הקמת לקוח (`npm run onboard`), ובדיקות ההרשאה והבידוד.

## 1. החלטות שנדרשות ממך לפני P1
| # | החלטה | המלצה |
|---|---|---|
| 1 | מזהי הפרויקטים (נקבע, ראו סעיפים 7 ו־10) | `pageloom-portal-prod`; הגיבוי בפרויקט הקיים `pageloom-portal-backup` (לא נוצר פרויקט גיבוי חדש) |
| 2 | חשבון חיוב ותקרה | אותו חשבון עסקי (`01A8E2-7B52CC-B34876`, ₪), תקציב מסונן לפרויקט, התחלה ב־35 ₪ לחודש עם התראות 30/50/80/100%, ובחינה מחדש אחרי החודש הראשון |
| 3 | אזור | `europe-west1` (כמו בפיילוט) |
| 4 | כתובות | כתובת לפאנל (למשל `portal.<דומיין>`) וכתובת לאתר הלקוחה. הדומיינים נקבעים אצלך, ו־DNS הוא שלב נפרד (P8) |
| 5 | אחסון הנתיב הציבורי | המלצה: Hosting כשכבת מטמון מול Cloud Run (כבר כך בפיילוט, ללא עלות נוספת משמעותית). חלופה: קריאה ישירה מהבאקט הציבורי |
| 6 | שליחת מייל הזמנה והתראת פנייה | בהתחלה ידנית (קישור ההזמנה נשלח על ידך). שירות שליחה דורש אישור נפרד, ראה P9 |
| 7 | נעילת Retention בגיבוי | **בלתי הפיכה.** המלצה: להפעיל נעילה רק אחרי חודש של גיבויים תקינים, באישור נפרד |

## 2. השלבים

| שלב | פעולה | מה נוצר או משתנה | הפיך? | אימות | נוסח אישור מוצע |
|---|---|---|---|---|---|
| **P1** | יצירת פרויקט, חיבור לחשבון החיוב, תקציב והתראות | פרויקט ריק + תקציב מסונן לפרויקט | כן (מחיקת פרויקט, שחזור 30 יום) | פרויקט פעיל, חיוב מחובר, תקציב רשום עם 4 ספי התראה | `APPROVE PORTAL PROD: P1 PROJECT + BUDGET (billing=<מזהה>, cap=<סכום>, project=<מזהה>)` |
| **P2a** | Firestore Native, `europe-west1`, מוגן מפני מחיקה, PITR; חוקי Firestore (חסימה מלאה, רק Admin SDK) | מסד נתונים | חלקית (נתונים) | מסד ריק, חוקים נפרסו, פתיחת קריאה מהדפדפן נכשלת | `APPROVE PORTAL PROD: P2a FIRESTORE` |
| **P2b** | Identity Platform: MFA (TOTP) לצוות, **הגנה מפני ניחוש כתובות אימייל**, מדיניות סיסמה בשרת (12+), תבניות מייל בעברית ושולח, דומיינים מורשים | הגדרות אימות | כן | איפוס עבור כתובת לא קיימת מחזיר תשובה זהה, הרשמה עם סיסמה חלשה נדחית, תבניות מוצגות | `APPROVE PORTAL PROD: P2b IDENTITY PLATFORM` |
| **P3** | הפעלת ה־APIs הנדרשים, חשבונות שירות (`portal-api`, `portal-scan`, `portal-build`), תפקידי IAM מינימליים, Artifact Registry עם מדיניות ניקוי | חשבונות שירות ו־IAM | כן | רשימת ההרשאות תואמת בדיוק לטבלה, אין מפתחות, אין תפקיד רחב | `APPROVE PORTAL PROD: P3 SERVICE ACCOUNTS + IAM` |
| **P4** | ארבעה דליי Storage (quarantine, clean, published, backup): Public Access Prevention (פרט ל־published לקריאה בלבד), Versioning, מחזור חיים מ־`portal/deploy/*.json`, הרשאות לפי דלי | אחסון | כן (ריק); גיבוי עם Retention נעול: לא | הרשאות כתיבה וקריאה לפי חשבון שירות, גישה ציבורית רק ל־published, דלי quarantine חסום | `APPROVE PORTAL PROD: P4 BUCKETS` |
| **P5** | בנייה ופריסה: Job הסריקה ושירות `portal-api` (Cloud Build עם `portal-build`), Hosting, בדיקת EICAR אמיתית | שירותי ריצה | כן (חזרה לגרסה קודמת) | `/healthz`, EICAR נדחה, בדיקת בידוד חיה (כמו 13/13 בפיילוט) | `APPROVE PORTAL PROD DEPLOY: P5 SCAN + API + HOSTING` |
| **P6** | ניטור וגיבוי: בדיקת זמינות, התראות (5xx, כשל סריקה, כשל גיבוי, תקציב), Scheduler לגיבוי יומי לפרויקט הגיבוי, בדיקת שחזור על דייר דמה | משאבים בענן | כן (ללא נעילת Retention) | התראת בדיקה מגיעה למייל, גיבוי יומי ראשון מצליח ושחזור מאומת | `APPROVE PORTAL PROD: P6 MONITORING + BACKUP` |
| **P7** | חשבון בעלים (אתה מגדיר סיסמה ו־MFA בעצמך) ותרגול מלא עם **לקוח דמה** בייצור: הקמה, הזמנה, פרסום, בדיקה מהטלפון, פנייה מהטופס, גיבוי ושחזור, ואז ניקוי מאומת | נתוני דמה זמניים | כן | כל הבדיקות עוברות והניקוי מושלם (אותו נוהל של הפיילוט) | `APPROVE PORTAL PROD: P7 OWNER + DRY RUN` |
| **P8** | דומיינים: חיבור כתובת הפאנל ואתר הלקוחה, SSL, `allowedOrigins`; ללא נגיעה ברשומות קיימות אחרות | DNS ו־Hosting | כן | HTTPS תקין, הטופס שולח רק מהכתובת המורשית | `APPROVE PORTAL PROD: P8 DOMAINS (portal=<כתובת>, site=<כתובת>)` |
| **P9** | לקוחה ראשונה אמיתית: הקמה מתבנית DEAR·RA·MONA, קישור הזמנה, העלאת האתר, פרסום ראשון, והפעלת גיבוי יומי (ובאישור נפרד, שליחת מייל) | נתוני לקוח אמיתיים | חלקית | הלקוחה נכנסת, עורכת, מפרסמת; הפנייה הראשונה מגיעה לפאנל | `APPROVE PORTAL PROD: P9 FIRST CLIENT (name=<שם>)` |

## 3. תנאים לפני P9 (לא פעולות ענן)
- אישור נוסח ההסכמה בטופס מול מדיניות הפרטיות של הלקוחה, ואישור שהתמונות שלה.
- תנאי שימוש ומדיניות פרטיות לפאנל.
- החלטה על התראת פנייה חדשה (מייל או בדיקה ידנית) ועל תקופת שמירה לפניות.
- הוראות בנייה מחדש של התבנית (README) נבדקו על מחשב נקי.

## 4. סיכונים ותלות
- **חשבון חיוב משותף** עם `pageloom-os-production`: כשל תשלום משפיע על שניהם. התקציב מסונן לפרויקט והתראה נשלחת במייל.
- **עלות:** אומדן הפיילוט (₪1.69 ללא פעילות, ₪2.65 עם שלושה לקוחות) נועד לפיילוט. לפני P1 אעדכן אותו עם תעבורה ציבורית, גיבוי יומי וניטור, ולא אשתמש בו כהבטחה.
- **נתיב ציבורי:** בלי מטמון, כל טעינת אתר מגיעה ל־Cloud Run. לכן המלצה 5 בסעיף 1.
- **טופס ציבורי:** מוגן בקצב, בפח דבש ובכתובת מורשת. לפני תעבורה אמיתית לשקול App Check או CAPTCHA.
- **חזרה אחורה:** כל פריסה שומרת את הגרסה הקודמת (`gcloud run services update-traffic … --to-revisions=<קודמת>=100`). מחיקת פרויקט היא הדרך האחרונה.

## 5. מה לא ייגע
`pageloom-os-production`, אתר השיווק, `clients.pageloom.co.il`, לידים ו־HubSpot, גיבויי ה־OS הקיימים, הפיילוט `pageloom-portal-pilot` (נשאר כסביבת בדיקות).

## 6. איך נתקדם
אני אציג כל שלב עם הפקודות המדויקות, הרשאות ועלות מעודכנת, ואחכה לנוסח האישור של אותו שלב. אין שרשור של שלבים בלי אישור, ואין הסקה מאישור קודם.

## 7. החלטות שנקבעו (2026-12-11, לפי ההמלצות בסעיף 1)
פרויקטים `pageloom-portal-prod` ו־`pageloom-portal-prod-backup` · חשבון חיוב `01A8E2-7B52CC-B34876` (₪), תקציב 35 ₪ לחודש מסונן לשני הפרויקטים, התראות 30/50/80/100% ותחזית 100% · אזור `europe-west1` · הנתיב הציבורי דרך Hosting כמטמון · הזמנות ידניות בשלב הראשון · נעילת Retention בגיבוי רק אחרי חודש גיבויים תקינים ובאישור נפרד · שמות הדומיינים (סעיף 1 פריט 4) טרם נמסרו ונדרשים רק ב־P8. **זו קביעת החלטות בלבד ואינה אישור של אף שלב.**

## 8. P1 בפירוט (בקשה לאישור; טרם בוצע)
מה ייעשה, לפי סדר, ורק אחרי הנוסח המדויק בסוף הסעיף. הפקודות מבוססות על E0 של הפיילוט (שבוצע בהצלחה), עם התיקונים שנלמדו שם.
0. אימות לפני כל שינוי (קריאה בלבד): החשבון הפעיל ב־gcloud הוא `pageloom.studio@gmail.com`, הוא `billing.admin` של החשבון, החשבון פתוח ובשקלים, ומזהי הפרויקטים פנויים.
1. `gcloud projects create pageloom-portal-prod --name="PageLoom Portal Prod" --no-enable-cloud-apis` ואותו דבר ל־`pageloom-portal-prod-backup` (ללא Organization, כמו בפיילוט; אם יופיע Organization או Folder אעצור ואשאל).
2. `gcloud billing projects link <פרויקט> --billing-account=01A8E2-7B52CC-B34876` לשניהם.
3. `gcloud services enable billingbudgets.googleapis.com --project=pageloom-portal-prod`: ה־API היחיד שיופעל ב־P1.
4. `gcloud billing budgets create --billing-account=01A8E2-7B52CC-B34876 --display-name=portal-prod-35ILS --budget-amount=35ILS` עם סינון לשני הפרויקטים, ספי 30/50/80/100% ותחזית 100%, ברירת המחדל של Google (מייל למנהלי החיוב). הקריאה תרוץ עם `--billing-project=pageloom-portal-prod`.
5. אימות בקריאה בלבד: `billing projects describe` לשניהם, `billing budgets list`, ורשימת ה־APIs המופעלים (רק `billingbudgets`).

**לא ייעשה ב־P1:** הפעלת שירותים אחרים, חשבונות שירות, דליים, Firestore, Identity Platform, פריסה, DNS, או נתונים כלשהם. לא נוגעים בתקציבים הקיימים בחשבון ולא ב־`pageloom-os-production` או בפיילוט.

**הערות ביצוע מהפיילוט:** פקודות עם שמות שמכילים רווח ירוצו ב־PowerShell; יצירת התקציב עשויה להידחות כמה דקות עד שהרשאות הפרויקט מתפשטות (ניסיון חוזר, לא עקיפה).

**ביטול:** מחיקת התקציב, `gcloud billing projects unlink` ו־`gcloud projects delete` לשניהם (שחזור 30 יום). לא נוצרים נתונים.

**עלות:** פרויקטים ריקים ללא שירותים אינם מחויבים. התקרה 35 ₪ לחודש היא תקציב והתראה, לא חסימה אוטומטית.

**נוסח האישור הנדרש (בהודעה נפרדת שלך):**
`APPROVE PORTAL PROD: P1 PROJECT + BUDGET (billing=01A8E2-7B52CC-B34876, cap=35 ILS, projects=pageloom-portal-prod,pageloom-portal-prod-backup)`

## 9. סטטוס P1: **בוצע חלקית** (2026-12-11, באישור `APPROVE PORTAL PROD: P1 PROJECT + BUDGET …`)
**בדיקות קריאה לפני ההרצה:** החשבון הפעיל `pageloom.studio@gmail.com` (נוסף ל־`core/project` ברירת המחדל הוא `pageloom-os-production`, ולכן כל פקודה רצה עם `--project` מפורש); חשבון החיוב `PageLoom` פתוח ובשקלים, עם `roles/billing.admin`; אין Organization.
**ממצא כפילות:** כבר קיים `pageloom-portal-backup` (מספר 642158234912, נוצר 2026-12-03), פרויקט הגיבוי של הפיילוט: חיוב מחובר, `firestore`, `firebaserules`, `storage`, דלי `pageloom-portal-backup-data` (europe-west1, retention 14 ימים **לא נעול**), תקציב נפרד `portal-backup-35ILS`. לכן **`pageloom-portal-prod-backup` לא נוצר**, לפי ההוראה לעצור.
**מה נוצר:**
- פרויקט `pageloom-portal-prod` (מספר 528826610064, ללא Organization, בעלים `pageloom.studio@gmail.com`), חיוב מחובר.
- API יחיד מופעל: `billingbudgets.googleapis.com`.
- תקציב `portal-prod-35ILS` (מזהה `866356f4-8ee5-45b7-bb2d-d70dd54b12a7`): 35 ₪ לחודש, מסונן ל־`pageloom-portal-prod` בלבד, התראות ב־30/50/80/100% ותחזית 100%, ברירת המחדל של Google (מייל למנהלי החיוב).
**סטייה מהנוסח המאושר:** התקציב מכסה פרויקט אחד ולא שניים (פרויקט הגיבוי החדש לא נוצר). אפשר להרחיב אותו אחרי ההחלטה.
**לא שונה:** `pageloom-os-production` (`billingbudgets` נשאר כבוי), הפיילוט, `pageloom-portal-backup`, התקציבים הקיימים. לא נוצרו חשבונות שירות, דליים, נתונים או IAM נוסף.
**הערת ביצוע:** יצירת התקציב נכשלה בניסיון הראשון בגלל הפצת הרשאות, והצליחה בניסיון השני אחרי דקה.
**החלטה פתוחה לפני P4/P6:** להשתמש ב־`pageloom-portal-backup` הקיים כפרויקט הגיבוי של הייצור (צריך להפריד לפי קידומת דלי, ולהחליט אם retention של 14 יום מספיק), או ליצור `pageloom-portal-prod-backup` נפרד, ולהרחיב בהתאם את התקציב.

## 10. החלטה: פרויקט הגיבוי של הייצור (2026-12-11)
**נבחר:** להשתמש ב־`pageloom-portal-backup` הקיים (מספר 642158234912). `pageloom-portal-prod-backup` **לא ייווצר**, וסעיף 7 והמלצה 1 בסעיף 1 מתעדכנים בהתאם. זו החלטה בלבד, ללא פעולה בענן.
**השלכות לשלבים הבאים (כל פעולה באישור נפרד):**
1. **הפרדה בין פיילוט לייצור בתוך הדלי** `pageloom-portal-backup-data`: קידומת נפרדת לייצור (למשל `prod/<tenantId>/…`) ו־`pilot/…` לפיילוט, והרשאות `portal-api` של הייצור מוגבלות לקידומת שלו (תנאי IAM על הדלי) כדי שהפיילוט והייצור לא יקראו או ידרסו זה את זה. אם תנאי קידומת אינו נתמך בדלי הזה, אציע דלי נפרד באותו פרויקט.
2. **Retention:** 14 ימים לא נעול. לפני נתוני אמת להחליט אם מספיק (אני ממליץ על 30–35 ימים לגיבוי יומי), ונעילה רק אחרי חודש גיבויים תקינים (באישור נפרד, בלתי הפיכה).
3. **תקציב:** `portal-backup-35ILS` הקיים מכסה את הפרויקט הזה, ו־`portal-prod-35ILS` מכסה את הייצור. אין צורך בהרחבה.
4. **הרשאות בין פרויקטים:** חשבון השירות של הייצור יקבל על הדלי רק `objectCreator` ו־`objectViewer` (כמו בפיילוט), ללא מחיקה או דריסה.
5. **סיכון משותף:** פרויקט אחד משרת גם פיילוט וגם ייצור. מחיקה, שינוי lien או שינוי IAM בו משפיעים על שניהם, ולכן כל שינוי בו ייעשה בשלב מסומן בנפרד.

## 11. P2a בפירוט: Firestore בייצור (בקשה לאישור; טרם בוצע)
**בדיקות שנעשו (קריאה בלבד, 2026-12-11):** בפיילוט: מסד `(default)`, `europe-west1`, Native, מוגן מפני מחיקה, PITR מופעל, `freeTier: true`. בייצור: Firestore API עדיין כבוי ואין מסד.
**ממצא חדש (דורש תיקון ב־P2a):** שאילתת יומן הביקורת (`/api/tenants/:t/audit`: `where tenantId == … orderBy at desc`) דורשת **אינדקס מורכב** ב־Firestore אמיתי. באמולטור הוא לא נדרש, ולכן לא נתפס בבדיקות. בפיילוט אין שום אינדקס מורכב, כלומר הנקודה הזו כנראה נכשלת שם (נקודה של צוות בלבד, לא של הלקוח). ב־P2a ייווצר האינדקס בייצור, ובנפרד (באישור משלו) אפשר ליצור אותו בפיילוט. שאילתות הגרסאות, הפניות והנכסים משתמשות באינדקסים חד־שדיים אוטומטיים.
**הפקודות, לפי סדר (כולן עם `--project=pageloom-portal-prod` מפורש; ברירת המחדל של gcloud היא `pageloom-os-production`):**
1. `gcloud services enable firestore.googleapis.com firebaserules.googleapis.com firebase.googleapis.com --project=pageloom-portal-prod`
2. `firebase projects:addfirebase pageloom-portal-prod`: נדרש לפריסת החוקים ולשלבים P2b ו־P5 (כמו בפיילוט).
3. `gcloud firestore databases create --database="(default)" --location=europe-west1 --type=firestore-native --delete-protection --enable-pitr --project=pageloom-portal-prod` (אמת דגלים מול `--help` לפני הרצה).
4. מתוך `portal/`: `firebase deploy --only firestore:rules --project pageloom-portal-prod --dry-run` ואז בפועל. תוכן החוקים: `allow read, write: if false` לכל הנתיבים (רק Admin SDK). לא נפרסים Hosting או Storage, ולכן ה־`firebase.json` (שבו `hosting.site` קבוע לפיילוט) לא נוגע בייצור.
5. `gcloud firestore indexes composite create --collection-group=auditLog --query-scope=collection --field-config=field-path=tenantId,order=ascending --field-config=field-path=at,order=descending --project=pageloom-portal-prod`
**אימות (קריאה בלבד):** תיאור המסד (אזור, Native, הגנת מחיקה, PITR), רשימת APIs מופעלים (4 בלבד: budgets, firestore, firebaserules, firebase), גרסת החוקים, האינדקס במצב READY, וקריאה לא מאומתת ל־REST של Firestore בפרויקט נדחית (401/403). IAM לא השתנה.
**עלות:** מסד ראשון בפרויקט זכאי למכסה החינמית (1 GiB, 50K קריאות ו־20K כתיבות ביום). מסד ריק עם PITR: כמעט 0 ₪. הוא יגדל עם השימוש, והתקציב (35 ₪) והתראותיו ממשיכים לשמור.
**ביטול:** ביטול הגנת המחיקה (`gcloud firestore databases update --no-delete-protection`) ומחיקת המסד הריק, כיבוי ה־APIs, או מחיקת הפרויקט. אין נתונים בשלב זה.
**לא ייעשה:** Identity Platform (P2b), חשבונות שירות (P3), דליים (P4), פריסה (P5), נתונים, IAM, או נגיעה בפיילוט/`pageloom-os-production`/`pageloom-portal-backup`.
**נקודה לפני P5 (לא P2a):** `firebase.json` מכיל `hosting.site: "pageloom-portal-pilot"`. לפני פריסת Hosting בייצור יש להפוך זאת לפרמטר (או לקובץ תצורה נפרד לייצור), אחרת הפקודה תכוון לאתר הפיילוט. אתקן בקוד מקומי לפני P5.
**נוסח האישור הנדרש:** `APPROVE PORTAL PROD: P2a FIRESTORE (project=pageloom-portal-prod, region=europe-west1)`

## 12. P2a: **בוצע** (2026-12-11, באישור המשתמש בהודעה: "אני מאשר לבצע את P2a כפי שהוא מוגדר בסעיף 11")
**נוצר ואומת בפרויקט `pageloom-portal-prod` בלבד:**
- APIs: `firestore`, `firebaserules`, `firebase`. מסד `(default)`: `europe-west1`, Native, Standard, **הגנת מחיקה מופעלת, PITR מופעל**.
- Firebase נוסף לפרויקט (`firebase projects:addfirebase`).
- חוקי Firestore נפרסו אחרי `--dry-run`: `allow read, write: if false`. בדיקה לא מאומתת מול ה־REST של Firestore מחזירה 403.
- אינדקס מורכב ל־`auditLog` (`tenantId` עולה, `at` יורד): READY.
**סטייה מהתוכנית (חשוב):** `addfirebase` הפעיל אוטומטית כ־30 APIs נוספים (בהם `identitytoolkit`, `firebasehosting`, `bigquery*`, `pubsub`, `logging`, `monitoring`, `fcm` ועוד) והוסיף ל־IAM את חשבונות השירות של Firebase (`firebase.managementServiceAgent`, `firebase.sdkAdminServiceAgent`, `iam.serviceAccountTokenCreator`). זו התנהגות של Firebase, כמו בפיילוט. `identitytoolkit` פעיל אך **לא הוגדר** (P2b). לא כיביתי דבר. לא נוצרו משתמשים, נתונים, חשבונות שירות או דליים.
**לא שונה:** `pageloom-os-production`, הפיילוט, `pageloom-portal-backup`.
**ביטול:** `gcloud firestore databases update --no-delete-protection` ואז מחיקת המסד, או מחיקת הפרויקט.

## 13. הכנה לפריסה (נעשה מקומית בלבד; לא נפרס)
**בדיקות קריאה:** פרויקט הייצור מכיל Firestore + חוקים + אינדקס, בלי Storage, Cloud Run, Hosting או חשבונות שירות. דלי הגיבוי הקיים `pageloom-portal-backup-data`: PAP נאכף, UBLA, soft-delete 7 ימים, retention 14 ימים לא נעול, מחזור חיים (גרסאות לא־עדכניות נמחקות אחרי 45 יום).
**ממצא עיקרי:** קוד השרת היה נעול על הפיילוט בלבד (`server.ts`, `scan-server.ts`, `firebase.ts`, `server-config.ts`), ולכן לא היה אפשר להריץ אותו בייצור. תוקן מקומית:
- `server-config.ts`: רשימת היתר של שני פרויקטים בלבד (`pageloom-portal-pilot`, `pageloom-portal-prod`); `liveProject()` דורש ש־`GCLOUD_PROJECT` ומתג `PORTAL_LIVE_PROJECT` (או `PORTAL_LIVE_PILOT` הישן, כך שהפיילוט הרץ לא נשבר) יצביעו על אותו פרויקט מותר. כל פרויקט אחר, כולל `pageloom-os-production`, נדחה בהפעלה. חשבונות, דליים ו־authDomain נגזרים מהפרויקט.
- הגיבוי בדלי המשותף: ל־GcsStore נוספה קידומת קבועה לאזור, וייצור כותב תחת `prod/` (הפיילוט נשאר ללא קידומת). הקידומת נבדקת ומוסתרת מהקוד הקורא.
- `deploy/cloudbuild-*.yaml`: דלי הלוגים הפך לפרמטר `_BUILD_BUCKET`. `firebase.prod.json`: תצורה לייצור עם `hosting.site: pageloom-portal-prod` (פריסה בעתיד עם `--config firebase.prod.json`).
- בדיקות חדשות (`server-config.test.ts`); הסוויטה המלאה עוברת: 35 קבצים, 300 בדיקות; tsc נקי.
**חזרה לגרסה קודמת (לכל שלב פריסה):**
1. Cloud Run: `gcloud run services update-traffic <service> --to-revisions=<הקודמת>=100 --region europe-west1 --project pageloom-portal-prod` (השם נרשם לפני כל פריסה).
2. Hosting: `firebase hosting:rollback --project pageloom-portal-prod --config firebase.prod.json` (או `hosting:clone` מגרסה קודמת). זכור את `pinTag` של Hosting אחרי פריסת שירות.
3. חוקי Firestore: פריסה מחדש של הגרסה הקודמת מ־git (`firebase deploy --only firestore:rules`).
4. נתונים: שחזור דייר מהגיבוי (`restoreTenant`) או PITR של Firestore (7 ימים).
5. כל שלב מתועד עם שם הגרסה הקודמת לפני ההרצה.
**חסר עדיין לפני P4:** תנאי IAM בדלי הגיבוי (קידומת `prod/` ל־`portal-api` של הייצור): מותנה בבדיקה שהדלי תומך בכך (UBLA תומך ב־IAM conditions). אם לא, דלי נפרד.

## 14. הכנה לרימונה: מה כבר מכוסה ומה חסר
**מכוסה ונבדק (לא נבדק מחדש):** הזמנה, הרשמה, אימות, כניסה, איפוס סיסמה (`onboarding-auth.test.ts`), קליטת פניות והצגתן בפאנל, תיבת הסכמה, כלי הקמה `npm run onboard`.
**לא נוסף קוד חדש לנתיב ההזמנה, האיפוס והפניות:** לא נמצא פער שניתן לסגור מקומית. מה שנשאר הוא החלטות והגדרות ענן (למטה).
**החלטות שדורשות תשובה ממך לפני ההשקה:**
1. נוסח ההסכמה בטופס מול מדיניות הפרטיות שלה, ואישור זכויות התמונות.
2. תנאי שימוש ומדיניות פרטיות לפאנל (ומי מחזיק את תוכן הלקוחה).
3. התראת פנייה חדשה: מייל (דורש שירות שליחה ואישור) או בדיקה ידנית בפאנל.
4. תקופת שמירת פניות, והאם צריך "טופל"/מחיקה.
5. הגנת ספאם נוספת (App Check/CAPTCHA) לפני תעבורה אמיתית.
6. סשן שלא נשמר ברענון: מקובל?
7. דומיינים לפאנל ולאתר, ושולח מייל האיפוס/אימות (תבניות ב־P2b).
8. Retention של הגיבוי (30–35 יום) ונעילתו רק אחרי חודש.
9. דלי ובניה: אישור ליצירת `pageloom-portal-prod-build` (דלי לוגי בנייה, כמו בפיילוט).

## 15. נוסחי האישור לשלבים הבאים (לפי סדר הביצוע; כל אחד בהודעה נפרדת)
1. `APPROVE PORTAL PROD: P2b IDENTITY PLATFORM (project=pageloom-portal-prod)`
2. `APPROVE PORTAL PROD: P3 SERVICE ACCOUNTS + IAM (project=pageloom-portal-prod)`
3. `APPROVE PORTAL PROD: P4 BUCKETS (project=pageloom-portal-prod, backup=prefix prod/ in pageloom-portal-backup-data)`
4. `APPROVE PORTAL PROD DEPLOY: P5 SCAN + API + HOSTING (project=pageloom-portal-prod)`
5. `APPROVE PORTAL PROD: P6 MONITORING + BACKUP`
6. `APPROVE PORTAL PROD: P7 OWNER + DRY RUN`
7. `APPROVE PORTAL PROD: P8 DOMAINS (portal=<כתובת>, site=<כתובת>)`
8. `APPROVE PORTAL PROD: P9 FIRST CLIENT (name=<שם>)`
נוסח P2a שנדרש בתוכנית (`APPROVE PORTAL PROD: P2a FIRESTORE (project=pageloom-portal-prod, region=europe-west1)`) לא נשלח כלשונו; בוצע על סמך האישור הכתוב בהודעה, ואם תרצה נוסח מדויק לרישום, שלח אותו.

## 16. P2b בפירוט: Identity Platform בייצור (בקשה לאישור; טרם בוצע)
**בדיקות קריאה (2026-12-11):** בפיילוט: אימייל וסיסמה בלבד (אנונימי וטלפון כבויים), MFA במצב ENABLED עם TOTP בלבד, מדיניות סיסמה באכיפה (12 תווים, אות גדולה וקטנה וספרה), הגנת הסתרת קיום אימייל, דומיינים מורשים רק `*.firebaseapp.com` ו־`*.web.app`. **בייצור:** Identity Platform טרם אותחל (`config` מחזיר 404), אף על פי ש־`identitytoolkit` כבר מופעל.
**ממצא:** תבניות המייל בפיילוט הן ברירות המחדל באנגלית, ולא בעברית כפי שהתוכנית הניחה. ב־P2b אציע תבניות בעברית (איפוס, אימות, שינוי אימייל, הוספת גורם שני), עם השם "PageLoom" כתוב בגוף ולא `%APP_NAME%` (ששם הפרויקט הטכני). השולח נשאר `noreply@pageloom-portal-prod.firebaseapp.com` עד P8 (שולח מדומיין שלך דורש DNS), ולכן כנראה יגיע לעיתים לספאם: צריך לבדוק בפועל.
**הטיפול בפלט:** תגובת ה־API מכילה `hashConfig` (פרמטרי גיבוב סיסמאות של הפרויקט). הוא הודפס לפלט הסשן בבדיקה של הפיילוט (כמו ב־E1). לא נשמר בקבצים. בייצור כל קריאה תסונן כך שלא יודפס.
**השלבים (כולם `--project`/`x-goog-user-project` מפורש = `pageloom-portal-prod`; תחביר נבדק מול ה־API לפני הרצה):**
1. אתחול Identity Platform: `POST identitytoolkit.googleapis.com/v2/projects/pageloom-portal-prod/identityPlatform:initializeAuth`. שדרוג זה חשבוני (דורש חיוב מחובר, קיים). המכסה החינמית: 50,000 משתמשים פעילים בחודש; TOTP ללא עלות (SMS לא מופעל).
2. הגדרה אחת (PATCH עם `updateMask`) שמשחזרת את הפיילוט: אימייל וסיסמה בלבד, אנונימי כבוי, טלפון כבוי; MFA ENABLED עם TOTP בלבד; מדיניות סיסמה ENFORCE (12/גדולה/קטנה/ספרה); `enableImprovedEmailPrivacy: true`; הרשמה עצמית פתוחה (נדרשת לזרימת ההזמנה, והשרת משייך רק עם הזמנה תקפה); דומיינים מורשים: `pageloom-portal-prod.firebaseapp.com`, `pageloom-portal-prod.web.app` (ללא localhost; דומיינים מותאמים נוספים רק ב־P8).
3. תבניות מייל בעברית (בקריאה נפרדת, כדי שאפשר יהיה לבטל אותן בנפרד).
4. אפליקציית Web ל־Firebase (`firebase apps:create WEB "PageLoom Portal"`) כדי לקבל `apiKey` לדפדפן (נדרש ב־P5 כ־`PORTAL_WEB_API_KEY`; מפתח זה אינו סוד, אך לא ייכתב בקבצי ה־repo הציבורי).
5. הגבלת מפתח ה־API (API restrictions ל־Identity Toolkit ו־Secure Token בלבד, והגבלת referrer לשני הדומיינים) אם הפקודה נתמכת ב־gcloud המקומי; אם לא, אדווח ולא אשנה.
**אימות (קריאה בלבד ובדיקות שאינן יוצרות משתמש):** השוואת ה־config מול הפיילוט (ללא `hashConfig`); בדיקת `signUp` עם סיסמה חלשה נדחית ולא נוצר משתמש; בקשת איפוס לכתובת לא קיימת מחזירה תשובה זהה לתשובה לכתובת קיימת ואינה שולחת דבר; רשימת משתמשים ריקה (0). **לא ייווצר שום משתמש ב־P2b**: חשבון הבעלים הוא שלב P7.
**עלות:** 0 ₪ בהיקף הזה.
**ביטול:** החזרת ה־config (MFA, מדיניות, דומיינים) לערכים קודמים; מחיקת אפליקציית ה־Web; Identity Platform עצמו אינו ניתן לביטול אחרי אתחול, אך אינו עולה כסף וחסום בלי משתמשים. מחיקת הפרויקט מבטלת הכול.
**לא ייעשה:** יצירת משתמשים, חשבון בעלים, שליחת מיילים אמיתיים, חשבונות שירות, דליים, פריסה, DNS.
**נוסח האישור הנדרש:** `APPROVE PORTAL PROD: P2b IDENTITY PLATFORM (project=pageloom-portal-prod)`

## 17. מסלול מרוכז: P2b עד P6, אחרי בדיקות אבטחה מקומיות (2026-12-12; בקשה בלבד, לא בוצע)
**בדיקות אבטחה מקומיות שבוצעו:** סריקת כל הקבצים במעקב וההיסטוריה של הענף לסודות ולחומר לקוחה: נקי. `npm audit` לתלויות ייצור: נמצא ממצא חמור אחד (`zod` 3, צריכת זיכרון בולידציה של אוספים גדולים) ונסגר בשדרוג ל־zod 4.6.7 (typecheck נקי, 300 בדיקות עוברות; שער ה־CI ברמת high עובר). נותרו 8 ממצאים בינוניים בתלויות של `firebase-admin` ו־`@google-cloud/storage` (תיקון = שדרוג major): נדחה. גוף בקשה מוגבל ל־64KB, ולכן הסיכון בפועל נמוך. נקודה פתוחה: `portal-ci.yml` הוא תבנית שדורשת העתקה ידנית ל־`.github/workflows` (פעולה אנושית חד־פעמית, לפני PR).

**חבילות אישור (אפשר לאשר כל חבילה בנוסח אחד):**

| חבילה | כוללת | מה נוצר או משתנה | עלות צפויה | ביטול |
|---|---|---|---|---|
| **A: תשתית ללא ריצה** | P2b + P3 + P4 | הגדרות כניסה (MFA, מדיניות סיסמה, הסתרת אימייל, תבניות בעברית) ואפליקציית Web; חשבונות שירות `portal-api`, `portal-scan`, `portal-build` ללא מפתחות; מאגר Artifact Registry `portal` עם ניקוי; דליי quarantine, clean, published ו־build; הרשאות ברמת דלי בלבד (כמו הפיילוט); קשירה לדלי הגיבוי הקיים רק לקידומת `prod/` | 0 ₪ עד כמה שקלים בחודש (אחסון ריק) | כל משאב נמחק בנפרד; דליים ריקים; Identity Platform אינו הפיך אך אינו עולה |
| **B: פריסה** | P5 | בניית שני תמונות, שירות `portal-scan` פרטי ושירות `portal-api`, Hosting ל־`pageloom-portal-prod.web.app`, בדיקת EICAR ובדיקת בידוד חיה עם נתוני דמה וניקוי | Cloud Run עם scale-to-zero, Cloud Build בתוך המכסה החינמית: כמה שקלים בחודש | חזרה לרוויזיה קודמת, השבתת Hosting |
| **C: ניטור וגיבוי** | P6 | בדיקת זמינות, התראות (5xx, כשל סריקה, כשל גיבוי, תקציב), גיבוי יומי מתוזמן ל־`prod/`, בדיקת שחזור על דייר דמה | כמה שקלים בחודש (Scheduler ובדיקת זמינות; יש מכסה חינמית) | מחיקת המשימה והבדיקות |
אומדן כולל להערכה: כמה שקלים בחודש בפעילות נמוכה, בתוך התקציב של 35 ₪ והתראותיו. מחיר מדויק יתעדכן אחרי חבילה B לפי החיוב בפועל. **לא ייעשה בשום חבילה:** DNS, דומיינים, משתמשים אמיתיים, חשבון בעלים (P7), לקוחה (P9), נעילת Retention, שינוי בפיילוט או ב־`pageloom-os-production`.

**נוסחי אישור (מדויקים; כל אחד בהודעה משלו):**
1. חבילה A: `APPROVE PORTAL PROD: P2b IDENTITY PLATFORM + P3 SERVICE ACCOUNTS + P4 BUCKETS (project=pageloom-portal-prod, backup=prefix prod/ in pageloom-portal-backup-data)`
2. חבילה B: `APPROVE PORTAL PROD DEPLOY: P5 SCAN + API + HOSTING (project=pageloom-portal-prod)`
3. חבילה C: `APPROVE PORTAL PROD: P6 MONITORING + BACKUP (project=pageloom-portal-prod)`
כל חבילה נעצרת בסיומה ומדווחת. אישור חבילה אינו מכסה את הבאה.

## 18. נוסח מרוכז לרצף A, B, C (2026-12-12; בקשה בלבד, לא בוצע)
`APPROVE PORTAL PROD SEQUENCE: A + B + C (project=pageloom-portal-prod, backup=prefix prod/ in pageloom-portal-backup-data), stop at the first failed verification`
**כללים:** הרצף רץ לפי הסדר A, B, C. בסוף כל חבילה אני מריץ את האימות שלה ומדווח; כשל באימות עוצר את הרצף ואין המשך אוטומטי. כל תקלה שדורשת פעולה מחוץ להיקף החבילה (למשל הרשאה נוספת) נעצרת ומחכה לך. לא נכלל: DNS, משתמשים אמיתיים, חשבון בעלים, נעילת Retention, לקוחה, push/PR.

## 19. ביצוע הרצף A+B+C (2026-12-12, באישור `APPROVE PORTAL PROD SEQUENCE: A + B + C ...`, בתנאי עלות עד 35 ₪ לחודש)
**חבילה A (בוצעה, אומתה):** Identity Platform אותחל והוגדר כמו הפיילוט (אימייל וסיסמה, אנונימי וטלפון כבויים, MFA TOTP, מדיניות סיסמה 12/גדולה/קטנה/ספרה באכיפה, הסתרת קיום אימייל, דומיינים מורשים: שני הדומיינים של הפרויקט בלבד). אפליקציית Web `PageLoom Portal`; מפתח ה־API הוגבל ל־Identity Toolkit ו־Secure Token ולשני הדומיינים. חשבונות שירות `portal-api`, `portal-scan`, `portal-build`, `portal-scheduler` (ללא מפתחות; 0 מפתחות משתמש), תפקיד מותאם `portalApiAuth`, `datastore.user` ל־API, `logging.logWriter` ל־build. מאגר Artifact Registry `portal` עם ניקוי (3 אחרונות, מחיקה אחרי 30 יום). ארבעה דליים ב־`europe-west1` (quarantine, clean, published, build) עם אותן הגדרות כמו בפיילוט, והרשאות ברמת דלי זהות למטריצת הפיילוט (ציבורי: `legacyObjectReader` על published בלבד). גישה לדלי הגיבוי הקיים: `objectCreator` + `objectViewer` ל־`portal-api` של הייצור עם תנאי קידומת `prod/`. בדיקה אנונימית: רשימות נדחות (401), quarantine/clean 403, published 404.
**סטיות וממצאים בחבילה A:**
- **תבניות המייל בעברית לא הוחלו:** ה־API דחה את העדכון (`EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED`). התבניות נשארו ברירות המחדל באנגלית, כמו בפיילוט. לבדוק אם אפשר אחרי חיבור דומיין (P8) או דרך הקונסולה.
- **`addfirebase` הפעיל כ־30 APIs נוספים** (ראו סעיף 12). בנוסף הופעל `apikeys` (להגבלת המפתח), ו־`cloudscheduler`, `run`, `cloudbuild`, `artifactregistry`, `iam`, `iamcredentials`.
- **התנאי על דלי הגיבוי אומת חיובית בלבד:** גיבוי אמיתי נכתב תחת `prod/` ונקרא. בדיקה שלילית (כתיבה מחוץ לקידומת נדחית) לא בוצעה: אי אפשר להתחזות ל־`portal-api` בלי להוסיף הרשאה, ובודק המדיניות לא קיבל את פורמט המשאב. יש לבדוק שוב ב־P7.
**חבילה B (בוצעה, אומתה חלקית):** שתי תמונות נבנו (`p5-1`; בדיקת ה־EICAR בתוך בניית הסריקה עברה), `portal-scan` פרטי (`run.invoker` רק ל־`portal-api`), `portal-api` ציבורי כמו הפיילוט, Hosting ב־`https://pageloom-portal-prod.web.app` (הדמו `site-demo` לא נפרס). הוסר `roles/editor` מחשבון ה־Compute הברירת מחדל. אומת: דף הבית 200, `/api/me` ללא כניסה 401, אתר ציבורי לא קיים 404, פנייה לאתר לא קיים 404, שירות הסריקה אנונימי 403, Firestore מהאינטרנט 403, אפס משתמשים ואפס אובייקטים בדליים. **לא בוצע:** בדיקת EICAR ובדיקת בידוד חיה מקצה לקצה דרך המערכת שנפרסה: מנגנון הבדיקה החיה (`portal/live/`) נעול על הפיילוט וחשבון בדיקה זמני, ודורש התאמה והרשאות זמניות. הקוד זהה לזה שעבר 13/13 בפיילוט והסוויטה המקומית (304 בדיקות). לבצע ב־P7 (ריצת דמה), עם התאמת המנגנון לייצור.
**שינוי קוד בזמן הרצף (נבדק, נפרס):** לא היה בקוד כל מנגנון לגיבוי מתוזמן (רק נקודות קצה לבעלים עם MFA). נוסף `POST /api/internal/backup-all` (`scheduled-backup.ts`): מקבל רק אסימון OIDC חתום של `portal-scheduler` (audience = כתובת ה־API), מגבה כל דייר ואת קובץ החשבונות, ומחזיר 500 ורושם שגיאה אם משהו נכשל. 4 בדיקות חדשות; הסוויטה: 36 קבצים, 304 בדיקות. תמונה `p5-2`, רוויזיה `portal-api-00002-llm`. **חזרה לגרסה קודמת:** `portal-api-00001-ss4` (ללא נקודת הגיבוי, ולכן משימת הגיבוי תיכשל ותתריע).
**חבילה C (בוצעה, אומתה חלקית):** משימת Scheduler `portal-backup-daily` (03:00 שעון ישראל, OIDC, ניסיון חוזר אחד). הרצה ידנית הצליחה מקצה לקצה: קובץ חשבונות נכתב ל־`gs://pageloom-portal-backup-data/prod/_accounts/` (בדלי קיים retention של 14 יום: שני קבצים ריקים ייחסמו למחיקה עד אז), לוג `scheduled-backup: done`. ערוץ התראות במייל `pageloom.studio@gmail.com` (בעל הפרויקט; הערוץ פעיל, מצב אימות ריק). בדיקת זמינות כל 5 דקות לאתר (עוברת). חמש מדיניות התראה: אתר לא זמין, שגיאות 5xx ב־API, כשל גיבוי מתוזמן, כשל משימת Scheduler, שגיאות בשירות הסריקה. **לא אומת:** קבלת מייל התראה בפועל (לא הופעלה התראה בדיקה); **לא בוצע:** בדיקת שחזור דייר דמה בייצור (אין דיירים; הלוגיקה נבדקה בפיילוט 9/9 ובבדיקות מקומיות). אין התראת "גיבוי לא רץ כלל" (רק כשל); הצעה: להוסיף מדד ביומן והתראת היעדר.
**עלות:** שירותים עם scale-to-zero, מאגר תמונות 352MB (מתחת למכסה), משימת Scheduler אחת נוספת. עלות בפועל תיבדק בחיוב; האומדן נשאר כ־2–3 ₪ בחודש (עד ~7 ₪), בתוך 35 ₪.
**הערה לפיילוט:** `server-config` דורש עכשיו `GCLOUD_PROJECT` גם בשירות הסריקה. פריסה מחדש של תמונת הפיילוט החדשה דורשת להוסיף משתנה זה; הרוויזיות הנוכחיות של הפיילוט לא הושפעו.
