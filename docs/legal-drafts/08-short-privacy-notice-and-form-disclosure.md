# DRAFT 08: short privacy notice and enquiry-form disclosure (NOT published, NOT in force, NOT legal advice)

Written to match what the product actually does today (checked in code, 2026-12-14). Replace every `[bracket]`. Nothing here is shown to anyone until the owner approves the text.

**Basis:** the Privacy Protection Authority's published position on the duty to inform (Privacy Protection Law section 11, as summarized on the official page, last updated 13.08.2025) asks that, when a person is asked for personal details, the request says: what is collected, for what purpose, to whom it may be passed and why, whether giving it is voluntary and what happens if they decline, who controls the database and how to reach them, and that the person may view and ask to correct their details. It asks for clear, simple language given at the same time as the request. This draft follows that list. Whether it is sufficient is not confirmed by anyone.

## A. Enquiry-form disclosure (one short paragraph next to the submit button)

**Hebrew (draft):**
> הפרטים שתמלאו (שם, טלפון או אימייל, ופרטי הפנייה) יישמרו כדי שנוכל לחזור אליכם בעניין הפנייה, ולא לשום מטרה אחרת. אין חובה למלא אותם; בלי פרטי קשר לא נוכל לענות. הם נשמרים במערכת ענן של [שם ספק האחסון] ויהיו נגישים ל[שם העסק] ול-PageLoom כמתפעלת הטכנית, ולא יימסרו לאחרים. הגוף האחראי: [שם העסק], [אימייל ליצירת קשר]. אפשר לבקש לעיין בפרטים, לתקנם או למחקם. פירוט נוסף: [קישור להודעת הפרטיות].

**English summary:** what is collected and why; voluntary, but without contact details we cannot reply; stored in a cloud system run by [host]; seen only by [business] and PageLoom as technical operator; not passed on; who is responsible and how to reach them; right to view, correct or ask for deletion; link to the notice.

**Checkbox:** the live form today has a required tick. This disclosure is written so that the notice itself carries the information. Whether to keep the tick or replace it with this line next to the button (one less control for the visitor) is an **owner decision**; the product records the wording version either way. Do not add any further checkbox. Never pre-tick.

## B. Short privacy notice (page linked from the form and from the Portal sign-in)

**Hebrew (draft), about 10 lines:**
> **הודעת פרטיות (טיוטה)**
> **מי אנחנו:** [שם העסק], [אימייל]. PageLoom מפעילה עבורנו את המערכות הטכניות.
> **מה נשמר ולמה:** (1) בטופס הפנייה: שם, טלפון/אימייל, תוכן הפנייה, מועד, וגרסת נוסח ההסכמה שהוצגה, כדי לענות לכם. כתובת ה-IP לא נשמרת כפי שהיא אלא כקוד מקוצר שנועד למניעת ספאם. (2) בפורטל הלקוחות: שם, אימייל והפעולות שלכם (בקשות תיקון, אישורים), כדי לבצע את העבודה ולתעד אישורים.
> **למי זה עובר:** ספקי התשתית שלנו (ענן, אחסון, בניית האתר) כדי להפעיל את השירות בלבד: [רשימת ספקים]. לא נמכר ולא משמש לשיווק.
> **כמה זמן:** פניות מהטופס: 12 חודשים לאחר הטיפול האחרון (ברירת מחדל מוצעת, טרם אושרה). קבצים מצורפים לתיקונים: 12 חודשים לאחר אישור האתר, או 90 יום אם האתר לא אושר. רישומי אישור: 7 שנים (ברירת מחדל מוצעת, טרם אושרה).
> **חובה למסור?** לא. בלי פרטי קשר לא נוכל לענות.
> **הזכויות שלכם:** לעיין בפרטים, לתקן, ולבקש מחיקה: [אימייל]. נשיב תוך [X ימים].
> **אבטחה:** גישה רק למורשים, התחברות מוגנת, כל לקוח רואה רק את הנתונים שלו.
> **עדכון אחרון:** [תאריך].

**English summary:** who; what is stored and why (form fields, shortened IP code for spam control, Portal name/email/actions); who receives it (infrastructure providers only, not sold, no marketing); retention (attachments 12 months after approval or 90 days if never approved; others to be decided); not mandatory; rights and contact; security.

## Facts used (verified in code or docs, 2026-12-14)
Form fields (name, email or phone, optional occasion/guests/location/message); consent wording version stored; IP stored only as a shortened hash; attachment retention periods decided 2026-12-13 and built but not scheduled; clients isolated by tenant; no marketing use of form data. Hosting provider region and exact provider names are to be confirmed from the project settings before publishing.

## Open points
Retention for enquiries and approval records; named controller; hosting provider list; whether the tick stays; Hebrew wording review by a native proofreader.
