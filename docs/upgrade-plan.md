# OPAL LAB — תוכנית שדרוג (ענף `feat/opal-upgrade-phase1`)

כל שינוי סכמה נעשה במיגרציה נוספת בלבד (`ADD COLUMN` / `ADD VALUE` / טבלה חדשה), ללא מחיקת עמודות או נתונים.
אין להריץ `prisma migrate deploy` על Production ללא אישור.

## שלב 2 — תיקוני אבטחה (בוצע בקוד, ללא שינוי סכמה)

| ממצא | תיקון | קבצים |
|---|---|---|
| פרטי שכר/קשר של עובדים נשלחו לרופא ולעובדי ייצור | רופא: ללא אובייקטי עובדים. עובדים ללא הרשאת הגדרות: שם וצבע בלבד | `src/lib/access-control.ts` |
| הגדרות מעבדה (GPS, gateToken) נשלחו לכולם | נשלחות רק למי שיש לו הרשאת הגדרות | `src/lib/access-control.ts` |
| PDF תעודת משלוח ציבורי וניתן לניחוש | קישור חתום HMAC (`?t=`) או משתמש מחובר עם גישה להזמנה | `src/app/files/orders/[filename]/route.ts`, `src/lib/shipping/public-pdf-token.ts`, `src/lib/shipping/whatsapp-message.ts` |
| רופא יכול לקבוע מחיר דרך API | שדות מחיר מהלקוח נמחקים כשהמבצע רופא; השרת מחשב מהמחירון | `src/lib/services/app-data.service.ts` (`withoutClientPricing`) |
| מחירונים של כל הרופאים | רופא מקבל רק את שלו; משתמש שאינו יוצר הזמנות — 403 | `src/app/api/doctor-prices/route.ts` |
| תנועות חלקי רופא של כל ההזמנות | היסטוריה וסיכום רק למודול מלאי | `src/app/api/inventory/doctor-parts/route.ts` |
| העלאת קבצים להזמנה זרה | `assertCanAccessOrder` + בדיקת נתיב Storage | `src/app/api/orders/files/{route,prepare,complete}` |
| שינוי/מחיקת קובץ ללא בעלות | `getAccessibleOrderFile` | `src/app/api/orders/files/[fileId]/route.ts` |
| עריכה/סיום טיוטה של רופא אחר | בדיקת בעלות ב-`updateDraftOrder` ו-`finalizeDraftOrder` | `src/lib/services/app-data.service.ts` |
| אין הגבלת ניסיונות התחברות | 5 כישלונות לחשבון / 15 דק' (AuditLog, עמיד בין שרתים) + 20 ל-IP (בזיכרון) | `src/lib/auth/login-rate-limit.ts`, `src/app/api/auth/login/route.ts` |
| חשבונות וסיסמאות דמו | הוסרה רשימת הדמו ממסך הכניסה; סיסמה חדשה/משתנה ≥ 8 תווים ולא מרשימה חלשה; סקריפטי איפוס דורשים `ALLOW_UNSAFE_DEV_SCRIPT=1` ונחסמים ב-production | `src/lib/auth/password-policy.ts`, `src/app/page.tsx`, `src/app/(dashboard)/settings/page.tsx`, `scripts/*` |

השפעה על נתונים קיימים: אין. סיסמאות קיימות לא שונו.
השפעה תפעולית: קישורי PDF שנשלחו בוואטסאפ לפני השינוי (ללא `?t=`) לא ייפתחו למי שאינו מחובר — יש לשלוח מחדש מעמוד השילוח.

## שלב 3 — ת.ז מטופל וחיפוש

- סכמה: `Patient.idNumber String?` + אינדקס. מחרוזת (אפסים מובילים). הזמנות קיימות: `NULL`.
- הצגה: טופס הזמנה חדשה (`src/app/(dashboard)/orders/new`), עריכה (`src/components/orders/order-edit-form.tsx`), צפייה (`/orders/[id]`), פורטל רופא (`src/components/portal/doctor-order-form.tsx`).
- תיאור: פורמט `שם / ת.ז` כפונקציית תצוגה אחת; כשאין ת.ז — שם בלבד (תאימות היסטורית).
- הרשאות ת.ז: מנהל/מזכירות ורופא ההזמנה. עובדי ייצור — ת.ז מוסתרת (redact ב-`filterSnapshotForUser`) — **החלטה נדרשת מהלקוח**.
- חיפוש: `GET /api/orders/search?q=` — `buildOrderWhereForUser` (רופא = רק שלו) + `OR` על `patient.name contains`, `patient.idNumber contains`, `doctor.name contains`. שדה חיפוש ב-`/orders` ו-`/workflow`.

## שלב 4 + 6 — שלבי ייצור ורשימות ניהול

- הרחבת `OrderCatalogCategory` (מיגרציית `ADD VALUE`): `DESIGNER`, `PRINTER`, `PRINT_MATERIAL`, `MILLING_MACHINE`, `MILLING_MATERIAL`.
- `OrderCatalogOption`: עמודות `imagePath String?`, `description String?` (תמונה בלבד / טקסט בלבד / שניהם).
- שימוש חוזר ב-`catalog-manage-modal.tsx` / `catalog-chip-field.tsx` + העלאת תמונה ל-Storage.
- טבלה חדשה `OrderProductionSelection(orderId, stage, kind, optionId?, label, imagePath?, recordedById, recordedAt)` — שומרת **עותק של השם** כך שמחיקה/שינוי שם של אפשרות לא משנה הזמנות היסטוריות; הזנה ידנית = `optionId NULL`.
- מחיקה בטוחה: אפשרות שבשימוש — הסתרה בלבד (כמו `isSystem`).
- עיצוב: "בחר שם מעצב" מחליף את כפתור "בחירת חומר ששימש בייצור". רשומות `ProductionMaterialUse` קיימות בשלב DESIGN נשארות ומוצגות לקריאה.
- הדפסה 3D: מדפסת + חומר. חריטה: חומר + מחרטה (שדות חדשים).
- ללא שינוי ב-`completeStage` / זרימת הייצור.

## שלב 5 — אזור אישי לשליחים

- `UserRole` + `COURIER`; `Courier.userId String? @unique`.
- `Shipment.courierId String?` (FK, `onDelete: SetNull`) + `arrivedAt`, `arrivedByUserId`, `arrivalPhotoPath`, `arrivalLatitude?`, `arrivalLongitude?`.
- שדרוג נתונים: סקריפט dry-run שמתאים משלוחים קיימים ל-Courier לפי שם+טלפון ומדווח לפני עדכון. `courierName/courierPhone` נשארים.
- `/courier` (מובייל): רק משלוחים עם `courierId` של השליח. פרטים: מספר תעודה, שם מרפאה/רופא, כתובת, טלפון, סטטוס. ללא מטופל/מחיר/קבצים.
- `POST /api/courier/shipments/[id]/arrive` — תמונה חובה, זמן ושליח נשמרים בשרת. לא משנה ל-`DELIVERED`.
- מנהל: סטטוס הגעה + תמונה בעמוד השילוח.

## שלב 8 — פורטל רופא

- מעקב: `completedStages` + `status` (נתונים קיימים) — מה הושלם / בתהליך.
- כספים: קיבוץ חודשי של `Payment` לפי `type` (`CHARGE`+`ADJUSTMENT` = חיובים, `PAYMENT` = תשלומים), יתרה מצטברת. סינון בשרת קיים (`payments` של הרופא בלבד).
- מלאי אישי: **חסום כרגע** — `DoctorPart` אינו משויך לרופא (אין `doctorId`), ולכן לא ניתן להציג מלאי אישי אמין. ראו שלב 9.

## שלב 9 — מלאי (תיעוד בלבד, ללא שינוי)

דרישת הלקוח: פיצול מודול המלאי ל"מעבדה" ו"רופאים". מצב נוכחי: `DoctorPart` הוא מאגר משותף (שם, קוד, כמות) ללא שיוך לרופא; תנועות `DoctorPartMovement` מקושרות להזמנה (ודרכה לרופא) אך לא ליתרה אישית.
תלות: תצוגת "המלאי שלי" בפורטל הרופא תלויה בהוספת שיוך `doctorId` (או טבלת יתרות לרופא) — יוגדר באפיון המלאי.

## בדיקות שבוצעו בשלב 2

- `tsc --noEmit` — עובר.
- `eslint` על הקבצים ששונו — רק ממצאים שקיימים גם ב-`main`.
- `next build` — עובר (משתני סביבה מדומים).
- `src/lib/access-control.selftest.ts`, `src/lib/auth/security.selftest.ts`, `src/lib/orders/doctor-pricing.selftest.ts` — עוברים.
- **לא נבדק**: קריאות API מול מסד נתונים אמיתי, התחברות בפועל, וואטסאפ/PDF מקצה לקצה — אין `.env` / מסד פיתוח בסביבה זו.
