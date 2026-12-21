# OPAL LAB — הליך פרסום מרוכז

ענף: `feat/opal-upgrade-phase1`. יעד: Vercel `wegodata001-ship-its-projects/opallab` (Git: `wegodata001-ship-it/OPALLAB`, ענף Production: `main`, דומיין: `opallab.vercel.app`).
פעולה אחת מרוכזת. אין מחיקה, איפוס או seed. כל שלב שמסומן **[אישור]** לא יבוצע בלי אישור מפורש.

## סדר הפרסום (סיכום)

| # | שלב | מתי | אישור |
|---|---|---|---|
| S | סגירת חשיפת ה-Data API (תיקון אבטחה) | **מיד**, בלי לחכות לשדרוג | [אישור] |
| 0 | בדיקות קריאה (preflight) | חלון הפרסום | — |
| 1 | גיבוי טרי: מסד + Storage, והצפנה | חלון הפרסום | [אישור] |
| 2 | `migrate-deploy-once.ts --execute` (שדרוג + נעילה) | חלון הפרסום | [אישור] |
| 3 | בדיקת מבנה + נעילה | מיד אחרי 2 | — |
| 5 | Push → PR → Merge → Deploy אחד | מיד אחרי 3 | [אישור] |
| 6 | בדיקות תפקידים | מיד אחרי 5 | — |
| 4 | Backfill שליחים | רק אחרי אישור עסקי | [אישור] |

## שלב S — תיקון אבטחה דחוף: Data API פתוח [בוצע]

ממצאים (21.12.2026, בדיקות קריאה בלבד):

- ה-Data API (PostgREST 14.5) פעיל, וסכמת `public` חשופה. ל-`anon` ול-`authenticated` יש SELECT/INSERT/UPDATE/DELETE על כל 68 הטבלאות, ו-RLS כבוי בכולן. ה-default privileges מעניקים את אותן הרשאות לכל טבלה חדשה.
- **בדיקה חיה:** עם המפתח הציבורי (publishable) ובלי התחברות, בקשת HEAD/count החזירה 200 עם מספר השורות המלא ב-`Patient`, `User`, `Order`, `Payment` ו-`TrustedDevice`. לא נשלפו נתונים. בלי מפתח: 401. GraphQL לא מותקן (404).
- המפתחות anon ו-publishable **אינם** בקוד הלקוח של Production (נסרקו 7 דפים ו-22 קובצי JS ב-`opallab.vercel.app`), אינם בהיסטוריית git, והקוד מעולם לא השתמש בהם. הם מוגדרים ב-Vercel כ-`NEXT_PUBLIC_*` ואינם בשימוש.
- **אין סימן לניצול:** לפי `pg_stat_statements`, מאז יצירת הפרויקט (08.07.2026) ועד הבדיקה, `anon` ו-`authenticated` לא הריצו אף שאילתה. ההסתייגות: הסטטיסטיקה פינתה רשומות 6 פעמים, כך שאין זו הוכחה מוחלטת.
- **ה-repo ב-GitHub ציבורי** (`visibility: PUBLIC`). הסכמה ושמות הטבלאות גלויים, אבל אין בו מפתחות.
- **תלות:** הקוד ניגש למסד רק דרך Prisma כ-`postgres`, בעלי הטבלאות, ולכן RLS לא חל עליו. Supabase משמש רק ל-Storage ול-Auth admin דרך מפתח השירות, בצד השרת. אין שימוש ב-`.from()`, `.rpc()`, REST, GraphQL או Realtime. `service_role` נגע רק בסכמת `storage`.

התיקון: `prisma/migrations/20261221100000_lockdown_public_schema/migration.sql`. הוא idempotent, ובמסד בלי תפקידי Supabase מדלג על השלבים שלהם. הוא:

- מפעיל RLS על כל טבלאות `public`.
- מבטל את הרשאות `anon` ו-`authenticated` (טבלאות, sequences, פונקציות).
- מבטל את ה-default privileges שלהם לטבלאות עתידיות של `postgres`.

`service_role` לא משתנה.

נבדק על עותק משוחזר (PGlite):
- `anon` נחסם.
- הבעלים (Prisma) ממשיך לקרוא ולכתוב.
- `service_role` ממשיך לעבוד.
- טבלה חדשה לא מקבלת הרשאות.
- הרצה חוזרת לא משנה דבר.
- ה-rollback מחזיר את המצב הקודם במדויק.

הפעלה מיידית, לפני השדרוג ובלי `DIRECT_URL`:

```
npx supabase db query --remote=<ref> -f prisma/migrations/20261221100000_lockdown_public_schema/migration.sql
npx supabase db query --remote=<ref> --read-only --output-format json -f scripts/security/verify-lockdown.sql
```

תוצאה צפויה: `rls_enabled = public_tables = 68`, ו-`anon_any_privilege = authenticated_any_privilege = default_acl_mentions_anon = 0`. בדיקה חיצונית: `smoke-roles.ts` עם `SUPABASE_URL` ו-`SUPABASE_PUBLISHABLE_KEY` צריך להחזיר שאינו 200 לכל טבלה. אחר כך בודקים בדפדפן כניסה, הזמנות, העלאת קובץ ופתיחת קובץ. ה-SQL לוקח נעילה קצרה על כל טבלה, עם `lock_timeout` של 5 שניות; אם הנעילה לא מתקבלת, השינוי כולו מתבטל.

**בוצע ב-21.12.2026 בסביבות 08:45 UTC, באישור:**
- המסד: `rls_enabled = public_tables = 68`, וכל ההרשאות של `anon`/`authenticated` וה-default privileges הם 0. אין טבלאות עם FORCE RLS. ל-`postgres` יש קריאה וכתיבה מלאות על 68/68 הטבלאות, ו-`service_role` ממשיך לגשת ל-`storage.objects`.
- בדיקה חיצונית עם המפתח הציבורי: 401 ב-`Patient`, `User`, `Order`, `Payment`, `TrustedDevice` ו-`Shipment`.
- האפליקציה: `/` מחזיר 200, `/api/data` ללא התחברות מחזיר 401, וניסיון כניסה עם משתמש שאינו קיים מחזיר 401 תקין. זה מוכיח שקריאה וכתיבה דרך Prisma עובדות.
- עדיין לא נבדקו בדפדפן כניסה אמיתית, הזמנות והעלאת קובץ (אין משתמשי בדיקה).

המיגרציה עדיין לא רשומה ב-`_prisma_migrations`. בפרסום, `migrate deploy` יריץ אותה שוב בלי שינוי, כי היא idempotent (נבדק בחזרה).

שכבה שנייה, אופציונלית והפיכה מיד: Dashboard → Project Settings → Data API → כיבוי ה-Data API (או הסרת `public` מ-Exposed schemas). זה לא משפיע על Storage ועל Auth.

החזרה (רק אם משהו לא צפוי נשבר, ובאישור; היא **פותחת שוב את החשיפה**): `scripts/security/lockdown-rollback.sql`.

כשהמיגרציה תרוץ בשלב 2 היא תרוץ שוב בלי שינוי ותירשם ב-`_prisma_migrations`.

המלצות המשך (לא חוסמות):
- להפוך את ה-repo ל-Private.
- להסיר מ-Vercel את `NEXT_PUBLIC_SUPABASE_ANON_KEY` ו-`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (לא בשימוש).
- להגדיר `NEXTAUTH_SECRET`. כרגע עוגיות הסשן וקישורי ה-PDF נחתמים ב-`SUPABASE_SERVICE_ROLE_KEY`, ולכן החלפת המפתח תנתק את כולם. **שינוי כזה מנתק את כל המשתמשים ודורש תיאום.**

## תשתית (נבדק)

- Vercel CLI מחובר כ-`wegodata002-1061`, הפרויקט `opallab` מקושר ל-repo הנכון.
- 10 משתני סביבה מוגדרים כ-**Sensitive** ל-Production ו-Preview. Vercel אינו מאפשר למשוך את ערכיהם — זה תקין ובטוח. `NEXTAUTH_SECRET` אינו מוגדר.
- **Preview ו-Production משתמשים באותו מסד.** כתובות ה-deployment מוגנות ב-Vercel SSO, אבל Preview של הענף עדיין רץ על נתוני אמת. לא לדחוף את הענף לפני המיגרציה.
- גרסת Production הנוכחית בת 52 יום.
- חיבור לבדיקות קריאה: `supabase db query --remote --read-only`, דרך התחברות דפדפן וללא סיסמת מסד.

## תוצאות Preflight (21.12.2026, קריאה בלבד, `opal-lab` / `xhzqpikhazjspxcgiprw`)

- נתונים: 360 הזמנות, 374 מטופלים, 16 רופאים, 24 משתמשים, 224 תנועות כספיות, 159 משלוחים, שליח אחד. המספרים גדלים בזמן אמת.
- מיגרציות: 39 הוחלו, אף אחת כושלת. `20261029130000_implant_height_details` שוחזרה ל-repo בתוכן זהה (ה-checksum תואם).
- Checksums: הענף **רק מוסיף** מיגרציות ואינו משנה אף מיגרציה קיימת. שני חריגים היסטוריים מ-`main`:
  - `20261022140000_drill_catalog_details` הוחלה מעותק CRLF; ה-checksum תואם לגרסת ה-CRLF.
  - `20260711140000_attendance_selfie_method` נערכה (הערה בלבד) אחרי שהוחלה.

  נבדק בפועל: `prisma migrate deploy` 7.8.0 מחיל את המיגרציות החדשות על עותק של `_prisma_migrations` מ-Production בלי שגיאה, ו-`migrate status` לא מתריע.
- Drift מול `main`: אין. PostgreSQL 17.6.
- Storage: ארבעה buckets פרטיים. ל-`storage.objects` מופעל RLS בלי policies, ולכן אין גישה ציבורית לקבצים.
- גיבויים של Supabase: פיזי יומי, ו-**PITR כבוי**.

## שלב 0 — בדיקות קריאה בלבד

```
npx supabase backups list --project-ref <ref>
npx supabase db query --remote=<ref> --read-only --output-format json -f scripts/preflight/preflight-readonly.sql > %TEMP%\opal-preflight.json
npx tsx scripts/preflight/compare-preflight.ts %TEMP%\opal-preflight.json
npx supabase db query --remote=<ref> --read-only --output-format json -f scripts/security/verify-lockdown.sql
```

שער מעבר: `RESULT: 0 blocking`.

## שלב 1 — גיבוי [אישור]

גיבוי ראשון: `%USERPROFILE%\OPALLAB-backups\20261221-100032\`. התיקייה נמצאת מחוץ ל-repo, עם הרשאות NTFS למשתמש ול-SYSTEM בלבד, ובתוכה `BACKUP-NOTES.txt`. בחלון הפרסום חוזרים על הגיבוי לתיקייה חדשה. הפקודות דורשות Docker Desktop פעיל, ואת Docker סוגרים בסיום:

```
npx supabase db dump --remote=<ref> -f <dir>\schema.sql
npx supabase db dump --remote=<ref> --data-only --use-copy -f <dir>\data.sql
npx supabase db dump --remote=<ref> --role-only -f <dir>\roles.sql
cd <dir>\storage
npx --prefix <repo> supabase storage cp -r ss:///order-files ./order-files --remote=<ref> --experimental -j 4
npx --prefix <repo> supabase storage cp -r ss:///inventory-images ./inventory-images --remote=<ref> --experimental -j 4
node %USERPROFILE%\OPALLAB-backups\backup-crypt.mjs encrypt <dir>
```

ב-Storage יש להשתמש בנתיב יעד יחסי, כי ה-CLI מפרש `C:\` כ-URL. אחרי ההצפנה מוחקים את `<dir>\storage\supabase\` אם נוצרה.

| רכיב | מכוסה | אומת |
|---|---|---|
| סכמת `public` | כן (`schema.sql`) | שוחזר ל-PostgreSQL 17: 737 מתוך 742 פקודות. דולגו רק 4 הרחבות של Supabase ו-publication |
| נתוני `public` כולל `_prisma_migrations` | כן (`data.sql`) | 68 טבלאות, 6,689 שורות, אפס פערים; 93/93 FKs תקינים אחרי שחזור |
| Supabase Auth (`auth.users`, `auth.identities`) | נתונים בלבד | ספירות תואמות; **לא נבדק שחזור** (סכמת auth מנוהלת על ידי הפלטפורמה). ההתחברות לאפליקציה נשענת על `public.User` |
| Storage — metadata | כן | ספירות תואמות |
| **Storage — תוכן הקבצים** | **כן** (`storage\`, 162 קבצים, 25.5MB) | 162/162 תואמים בנתיב ובגודל; hashes ב-`SHA256SUMS-storage.txt`; **העלאה חוזרת לא נבדקה** |
| הצפנה | כלי מוכן: `backup-crypt.mjs`, AES-256-GCM עם scrypt | נבדק על נתוני דמה (כולל סיסמה שגויה). **הגיבוי האמיתי עדיין לא מוצפן**, כי ההצפנה דורשת שתבחר סיסמה |

ההצפנה: `node backup-crypt.mjs encrypt <dir>`. הסקריפט מבקש סיסמה פעמיים, יוצר `<dir>.opalenc` ומפענח אותו מיד לבדיקה. רק אחרי ההודעה "Encrypted and verified" מוחקים את התיקייה הגלויה. אובדן הסיסמה פירושו אובדן הגיבוי. אסור להעלות גיבויים ל-GitHub, ל-Vercel או לכוננים משותפים.

מגבלות השחזור:
- שחזור מלא של Production אפשרי רק לגיבוי היומי האחרון (PITR כבוי).
- הגיבוי הלוגי מיועד לשחזור סלקטיבי, או לשחזור לפרויקט Supabase ריק. שחזור כזה לא נבדק.

## שלב 2 — מיגרציה [אישור]

שתי מיגרציות, לפי הסדר:
1. `20261221090000_opal_upgrade_patient_courier_production` — הוספה בלבד.
2. `20261221100000_lockdown_public_schema` — idempotent.

הן **לא** חלק מה-Build של Vercel. מריצים אותן פעם אחת ידנית, מה-commit של הפרסום, עם `scripts/release/migrate-deploy-once.ts`. הסקריפט משתמש ב-Prisma 7.8.0 שבפרויקט ובודק:

- `DIRECT_URL` מכוון לפרויקט `opal-lab` ובפורט 5432.
- גרסאות CLI, client ו-lockfile זהות.
- אין שינוי תוכן לא שמור ב-`prisma/` (התעלמות מהבדלי LF/CRLF).
- אין שורה כושלת, ואין מיגרציה שהוחלה במסד וחסרה ב-repo.
- ה-checksums תואמים לקבצים, ב-LF או ב-CRLF, מלבד החריג הידוע.
- הממתינות הן בדיוק שתי המיגרציות האלה.

עם `--execute`, הסקריפט:
- מנרמל ל-LF, כך שה-checksum יתאים ל-Linux.
- מריץ `prisma migrate deploy`.
- מוודא שאף ספירת שורות לא ירדה ושהנעילה הושלמה.
- מריץ את `scripts/verify-upgrade.ts`.

```
$s = Read-Host "DIRECT_URL" -AsSecureString
$env:DIRECT_URL = [Net.NetworkCredential]::new('', $s).Password
npx tsx scripts/release/migrate-deploy-once.ts            # בדיקה בלבד
npx tsx scripts/release/migrate-deploy-once.ts --execute  # בחלון המאושר
Remove-Item Env:DIRECT_URL
git checkout -- prisma                                    # מחזיר CRLF לעותק העבודה, בלי שינוי תוכן
```

`DIRECT_URL` נלקח מ-Supabase Dashboard → Connect (Direct או Session pooler, עם סיסמת המסד הקיימת). **לא לאפס את הסיסמה** — איפוס ישבור את Production.

**חזרה גנרלית (נבדקה):** הגיבוי שוחזר ל-PGlite, וה-runner הורץ עם `OPAL_MIGRATE_LOCAL_REHEARSAL=1`:
- שתי המיגרציות הוחלו, ונרשמו עם checksum של LF.
- הספירות לא השתנו.
- `verify-upgrade` עבר במלואו.
- הנעילה כיסתה 69 מתוך 69 טבלאות, כולל הטבלה החדשה.
- הרצה שנייה דיווחה "Nothing to do".

אסור: `migrate dev`, `db push`, `migrate reset`, `db seed`, `supabase db push/reset`.

## שלב 3 — בדיקת מבנה המסד

מריצים שוב את `preflight-readonly.sql` ואת `verify-lockdown.sql`. המיגרציות צריכות להופיע כהוחלו, האובייקטים החדשים צריכים להתקיים, הנעילה צריכה להיות מלאה, והספירות לא יורדות.

## שלב 4 — שיוך שליחים קיימים (לא לפני אישור עסקי)

ממצא מ-21.12: קיימת רשומת שליח אחת בלבד. היא נוצרה ב-22.08, לא נערכה מאז, ונוצרה לפני כל המשלוחים. כל 159 המשלוחים (02.09–13.12) נושאים ערך שם אחד וערך טלפון אחד, זהים לרשומה. מסך השילוח מחייב בחירה מתוך הרשימה, ולכן הנתונים מוכיחים איזה שליח **נבחר במערכת**, אך לא מי מסר בפועל.

1. Dry-run: `scripts/backfill-shipment-courier.ts`, או `scripts/preflight/courier-backfill-preview.sql`.
2. **[אישור עסקי]** `--execute`: מעדכן רק משלוחים שבהם `courierId IS NULL`. `courierName` / `courierPhone` לא משתנים. ניתן לבטל על ידי החזרת `courierId` ל-NULL.

עד האישור, השליח לא יראה משלוחים היסטוריים באזור האישי; משלוחים חדשים ישויכו אליו כרגיל.

## שלב 5 — Merge ו-Deploy אחד [אישור]

Push של הענף, Pull Request ל-`main`, Merge, ו-Vercel בונה Production אוטומטית. ה-Build ללא שינוי (`prisma generate && next build`).

## שלב 6 — בדיקות אחרי פרסום

אוטומטי (קריאה בלבד: GET, login ו-logout; מדפיס רק PASS/FAIL וספירות):

```
$env:OPAL_BASE_URL = "https://opallab.vercel.app"
$env:SUPABASE_URL = "https://<ref>.supabase.co"; $env:SUPABASE_PUBLISHABLE_KEY = "<publishable>"
# לכל תפקיד שנבדק (משתמש בדיקה קיים, בטרמינל בלבד):
$env:OPAL_TEST_DOCTOR_USERNAME = "..."; $env:OPAL_TEST_DOCTOR_PASSWORD = "..."
npx tsx scripts/release/smoke-roles.ts
```

הסקריפט בודק:
- **אנונימי:** 401 ב-`/api/data`, בחיפוש, באזור השליח ובניהול התחברויות שליחים.
- **Data API:** סגור לכל הטבלאות.
- **מנהל:** חיפוש וניהול שליחים.
- **מזכירות:** חיפוש; אזור השליח מחזיר 403.
- **ייצור ואריזה:** אין מספרי ת.ז; אזור השליח מחזיר 403.
- **רופא:** רק ההזמנות והתשלומים שלו, ללא רשימת שליחים.
- **שליח:** רק `/api/courier/shipments`; `/api/data` ריק; החיפוש מחזיר 403.

לפני הפרסום, ב-Production הנוכחי (21.12): `/api/data` ו-`/api/auth/me` עברו. החיפוש, `/api/courier/*` ו-`/api/couriers/logins` מחזירים 404, כי הם קיימים רק בקוד החדש.

ידני:

| תפקיד | בדיקה |
|---|---|
| מנהל | כניסה, הזמנות, חיפוש לפי שם / ת.ז / רופא, צפייה בת.ז, רשימות ייצור עם תמונה, יצירת התחברות לשליח, שיוך שליח למשלוח, העלאה ופתיחה של קובץ הזמנה |
| מזכירות | יצירת הזמנה עם ת.ז, עריכה, חיפוש לפי ת.ז |
| מעצב / הדפסה / חריטה | בחירת מעצב / מדפסת+חומר / חומר+מחרטה; לא רואה ת.ז; לא יכול לבחור בשלב של אחר |
| אריזה | רשימת שליחים מופיעה; לא רואה ת.ז; חתימת נמען ו-PDF תעודת משלוח |
| רופא | רק ההזמנות שלו, מעקב שלבים, סיכום חודשי תואם ליתרה במודול החשבונות, אין מלאי אישי |
| שליח | נכנס ל-`/courier` בלבד, רואה רק משלוחים שהוקצו לו, צילום הגעה (נייד, מצלמה, GPS), אין גישה ל-`/orders` |
| נוכחות | כניסה ויציאה ממכשיר מהימן / gate |

בנוסף: בדיקת API ישירה (מצפים ל-403 או 404) לשליח על משלוח של שליח אחר.

בדיקות שכבר עברו בקוד: `npx tsx src/lib/access-control.selftest.ts` ו-`npx tsx src/lib/opal-upgrade.selftest.ts`.

## שלב 7 — התאוששות

- **תקלה בקוד, לפני שנוצרו שליחים או אפשרויות ברשימות הייצור:** Vercel → Deployments → Instant Rollback. הקוד הישן עובד מול המסד המורחב והנעול.
- **אחרי שנוצרו משתמש `COURIER` או אפשרויות `DESIGNER`/`PRINTER`/…:** הקוד הישן יכשל בקריאת ערכי ה-enum החדשים. מעדיפים תיקון קדימה. חזרה לקוד הישן מחייבת קודם השבתה מבוקרת של הרשומות החדשות — לא מחיקה — ובאישור.
- **הנעילה שוברת משהו לא צפוי:** `scripts/security/lockdown-rollback.sql`, באישור. זה פותח מחדש את החשיפה, ולכן מתקנים את הגורם ומחילים שוב.
- **מיגרציה נכשלה:** לא מריצים reset. `prisma migrate status` ואז `verify-upgrade.ts`. אם לא נוצר דבר: `migrate resolve --rolled-back <name>` ואז הרצה חוזרת; אם הכול נוצר: `--applied`. שני המצבים באישור. בכל המצבים הקוד הנוכחי ממשיך לעבוד.
- **מוצא אחרון:** שחזור הגיבוי היומי מה-Dashboard (כל המסד, אובדן נתונים מאז הגיבוי), או שחזור סלקטיבי מהגיבוי הלוגי.

## הודעות לצוות

- קישורי PDF ישנים בוואטסאפ דורשים שליחה מחדש מעמוד השילוח.
- סיסמה חדשה או משתנה: לפחות 8 תווים, לא מרשימת סיסמאות חלשות. סיסמאות קיימות לא שונו.
