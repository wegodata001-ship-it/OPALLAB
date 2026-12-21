# OPAL LAB — הליך פרסום מרוכז (שלבים 2–8)

ענף: `feat/opal-upgrade-phase1` (`f6df93c`, `4aa0fbf` + כלי בדיקה). יעד: Vercel `wegodata001-ship-its-projects/opallab` (Git: `wegodata001-ship-it/OPALLAB`, ענף Production: `main`).
פעולה אחת מרוכזת. אין מחיקה, איפוס או seed. כל שלב שמסומן **[אישור]** לא יבוצע בלי אישור מפורש.

## תשתית (נבדק)

- Vercel CLI מחובר כ-`wegodata002-1061`, הפרויקט `opallab` קיים ומקושר ל-repo הנכון. התיקייה מקושרת (`.vercel/`, ב-`.gitignore`).
- 10 משתני סביבה מוגדרים כ-**Sensitive** ל-Production ו-Preview (`DATABASE_URL`, `DIRECT_URL`, `SUPABASE_SERVICE_ROLE_KEY`, …). Vercel אינו מאפשר למשוך ערכים רגישים, ולכן `vercel env run` / `env pull` לא מספקים חיבור למסד — זה תקין ובטוח.
- **Preview ו-Production משתמשים באותו מסד.** כל Preview של הענף רץ על נתוני אמת. לא לדחוף את הענף ל-GitHub לפני ההחלה, או לוודא Deployment Protection על Preview.
- חיבור למסד לבדיקות קריאה: Supabase CLI (`supabase db query --remote --read-only`) דרך התחברות דפדפן — ללא סיסמת מסד.

## תוצאות Preflight (21.12.2026, קריאה בלבד, פרויקט `opal-lab` / `xhzqpikhazjspxcgiprw`)

- מסד Production פעיל: 360 הזמנות (אחרונה `OP26-1166`, 21.12 08:14), 374 מטופלים, 16 רופאים, 24 משתמשים, 224 תנועות כספיות, 159 משלוחים, שליח אחד.
- מיגרציות: 39 הוחלו, אף אחת כושלת. `20261029130000_implant_height_details` הוחלה במסד אך חסרה ב-repo — שוחזרה בתוכן זהה (checksum תואם) ולכן אין לה השפעה על המסד. ניסיון כושל קודם של `20261029140000` סומן rolled-back והוחל מחדש בהצלחה.
- checksums במסד מחושבים על קבצים עם LF; ב-Windows הקבצים ב-CRLF. התוכן זהה — עוד סיבה להריץ `migrate deploy` מסביבת Linux (Vercel build).
- Drift מול `main`: אין (67 טבלאות, עמודות, סוגים, 33 enums). חריג ידוע ותואם: `Order.splintTypeIds` הוא NOT NULL במסד.
- מיגרציית השדרוג: אף אובייקט חדש לא קיים; PostgreSQL 17.6.
- Storage: `order-files` ו-`inventory-images` פרטיים, ללא הגבלת סוג קובץ, מגבלה ~47MB.
- שיוך שליחים (dry-run): 159/159 משלוחים יותאמו לשליח היחיד, 0 דו-משמעיים.
- גיבויים: פיזי יומי (8 ימים אחרונים, האחרון 21.12 04:49), **PITR כבוי**. נתונים שנוצרו אחרי הגיבוי האחרון אינם מכוסים — לכן גיבוי לוגי טרי (`supabase db dump`) בטרמינל שלך מיד לפני המיגרציה, או ביצוע מיד אחרי גיבוי לילי בשעה שקטה.

## שלב 0 — בדיקות קריאה בלבד (לאחר `supabase login`)

```
npx supabase projects list
npx supabase backups list --project-ref <ref>
npx supabase db query --remote=<ref> --read-only --output-format json -f scripts/preflight/preflight-readonly.sql > %TEMP%\opal-preflight.json
npx tsx scripts/preflight/compare-preflight.ts %TEMP%\opal-preflight.json
```

הבדיקה מאמתת: מסד נכון (ספירות, הזמנה אחרונה מול מה שרואים באפליקציה), 38 מיגרציות קודמות הוחלו, אין מיגרציה כושלת/לא מוכרת, אין drift מול `main` (טבלאות, עמודות, סוגים, nullability, enums), שהאובייקטים החדשים לא קיימים, PostgreSQL ≥ 12, ש-`IMAGE_ONLY` ו-`@couriers.opal.local` לא בשימוש, ושה-buckets `order-files` / `inventory-images` מתירים תמונות בגודל הנדרש (10MB / 5MB). הפלט נשמר ב-`%TEMP%` בלבד ואינו מכיל סודות.

שער מעבר: `RESULT: 0 blocking`. כל ממצא חוסם — עוצרים ומדווחים.

## שלב 1 — גיבוי [אישור]

1. `supabase backups list`: לוודא גיבוי יומי מהיממה האחרונה (או PITR פעיל). לרשום את זמן הגיבוי.
2. בנוסף, גיבוי לוגי עצמאי לפני השינוי: Supabase Dashboard → Database → Backups (או `supabase db dump` לסכמה ולנתונים) לתיקייה מוצפנת מחוץ ל-repo.
3. דרך שחזור: PITR / שחזור גיבוי יומי מה-Dashboard (משחזר את כל המסד לנקודת הזמן). זהו מוצא אחרון בלבד — נתונים שנוצרו אחרי הנקודה יאבדו.

## שלב 2 — מיגרציה בטוחה [אישור]

מיגרציה אחת: `20261221090000_opal_upgrade_patient_courier_production` — הוספה בלבד. נדרשת `DIRECT_URL`, שזמינה רק ב-Vercel / Supabase. שתי דרכים (בחירה נדרשת):

- **א. מהמחשב שלך:** בטרמינל שלך בלבד, להגדיר `DIRECT_URL` מ-Supabase Dashboard → Connect (סיסמת המסד הקיימת; **לא לאפס סיסמה** — זה ישבור את Production), ואז `npx prisma migrate status` ו-`npx prisma migrate deploy`. הסוד לא נשמר בקובץ ולא נשלח לצ'אט.
- **ב. בתוך ה-Build של Production ב-Vercel:** פקודת build חד-פעמית שמריצה `prisma migrate deploy` רק כאשר `VERCEL_ENV=production`, לפני `next build`. אין מגע אנושי בסודות; המיגרציה וה-Deploy הם פעולה אחת. דורש שינוי קטן ב-`package.json` באותו Merge.

אסור: `migrate dev`, `db push`, `migrate reset`, `db seed`, `supabase db push/reset`.

## שלב 3 — בדיקת מבנה המסד

`supabase db query --read-only -f scripts/preflight/preflight-readonly.sql` שוב: המיגרציה מסומנת כהוחלה, כל העמודות / ערכי ה-enum / הטבלה החדשה קיימים, והספירות זהות לשלב 0 (אין אובדן נתונים).

## שלב 4 — שיוך שליחים קיימים

1. סקריפט dry-run (`scripts/backfill-shipment-courier.ts`) או שאילתת קריאה מקבילה: כמה משלוחים יותאמו לשליח לפי שם+טלפון, כמה דו-משמעיים.
2. **[אישור]** `--execute`: מעדכן רק `courierId IS NULL`. `courierName` / `courierPhone` לא משתנים. ניתן לבטל ע"י החזרת `courierId` ל-NULL לאותם משלוחים.

## שלב 5 — Merge ו-Deploy אחד [אישור]

Push של הענף → Pull Request ל-`main` → Merge → Vercel בונה Production אוטומטית. לא פורסים שלבים בנפרד.

## שלב 6 — בדיקות אחרי פרסום

| תפקיד | בדיקה |
|---|---|
| מנהל | כניסה, הזמנות, חיפוש לפי שם / ת.ז / רופא, צפייה בת.ז, ניהול רשימות ייצור עם תמונה, יצירת התחברות לשליח, שיוך שליח למשלוח |
| מזכירות | יצירת הזמנה עם ת.ז, עריכה, חיפוש לפי ת.ז |
| מעצב / הדפסה / חריטה | בחירת מעצב / מדפסת+חומר / חומר+מחרטה; לא רואה ת.ז; לא יכול לבחור בשלב של אחר |
| אריזה | רשימת שליחים מופיעה; לא רואה ת.ז |
| רופא | רק ההזמנות שלו, מעקב שלבים, סיכום חודשי תואם ליתרה במודול החשבונות, אין מלאי אישי |
| שליח | נכנס ל-`/courier` בלבד, רואה רק משלוחים שהוקצו לו, צילום הגעה (נייד, מצלמה, GPS), אין גישה ל-`/orders`, `/api/data` ריק |

בנוסף: בדיקת API ישירה (403/404) לשליח על משלוח של שליח אחר, ולעובד ייצור על `/api/orders/search?q=<ת.ז>`.

## שלב 7 — התאוששות

- **תקלה בקוד, לפני שנוצרו שליחים או אפשרויות ברשימות הייצור:** Vercel → Deployments → Instant Rollback לפריסה הקודמת. הקוד הישן עובד מול המסד המורחב (עמודות nullable, טבלה חדשה לא בשימוש).
- **אחרי שנוצרו משתמש `COURIER` או אפשרויות `DESIGNER`/`PRINTER`/…:** הקוד הישן אינו מכיר את ערכי ה-enum ויכשל בקריאת משתמשים / קטלוג. לכן מעדיפים תיקון קדימה (hotfix). חזרה לקוד הישן מחייבת קודם השבתה מבוקרת של הרשומות החדשות — לא מחיקה — ובאישור.
- **המיגרציה נכשלה באמצע:** `prisma migrate status` יראה אותה כ-failed. לא מריצים reset. בודקים אילו פקודות הוחלו, משלימים / מסמנים `migrate resolve` באישור. כל הפקודות הן הוספה, כך שאין נתונים בסיכון.
- **מוצא אחרון:** שחזור PITR / גיבוי משלב 1.

## הודעות לצוות

- קישורי PDF ישנים בוואטסאפ דורשים שליחה מחדש מעמוד השילוח.
- סיסמה חדשה או משתנה: לפחות 8 תווים, לא מרשימת סיסמאות חלשות. סיסמאות קיימות לא שונו.
