# آرایشگاه آریو — Ario Barber

Two phone apps that install from a link (PWA), for Android and iPhone:

| App | Address after GitHub Pages is on |
|---|---|
| Customer (مشتری) | `https://<your-username>.github.io/ario-barber/` |
| Barber (آرایشگر) | `https://<your-username>.github.io/ario-barber/barber/` — PIN `1234` in test mode, email and password in shared mode |

## Install on a phone
- **iPhone:** open the link in Safari → Share button → **Add to Home Screen**.
- **Android:** open the link in Chrome → tap **Install**, or menu ⋮ → **Install app**.

## Test mode (default)
With no database set, bookings are saved **on that phone only**. To try the whole flow, open both apps on the same phone: book as a customer, then approve in the barber app.

## Shared mode (customers and barber on different phones)
Do these in order. Menu names in Supabase may differ slightly.

1. Create a free project at https://supabase.com.
2. **SQL Editor** → paste everything from `supabase.sql` → **Run**.
3. **Authentication → Sign In / Providers** → turn on **Allow anonymous sign-ins**. This is how customers are signed in, without typing anything.
4. **Authentication → Users → Add user** → your email and a strong password, with **Auto Confirm User** ticked.
5. **SQL Editor** → run this with your own email, to make that account the barber:
   ```sql
   insert into public.barbers (user_id)
   select id from auth.users where email = 'you@example.com';
   ```
6. **Project Settings → API**: copy the **Project URL** and the **anon public** key into `SUPABASE_URL` and `SUPABASE_KEY` in `store.js`. Never use the `service_role` or secret key there: it skips all protection.
7. Upload all the files. The site updates in about a minute.

Used the first version with Supabase? Running the new `supabase.sql` locks the old open `docs` table. Its bookings are kept there but do not appear in the apps. Upload the new files at the same time, because the old ones stop working.

### Customers who phone or walk in
In the barber panel, tap **+ ثبت نوبت تلفنی**, then choose the service, day and time and enter the name. The phone number is optional. The booking is confirmed at once and nobody else can take that time. These customers do not see the booking in the app, so call them if you move or cancel it.

If you set up Supabase before this was added, run `supabase.sql` again. It keeps existing bookings.

### Notifications
Shown even when the app is closed:
- **Barber:** each new customer booking, and each booking a customer cancels.
- **Customer:** the barber confirmed, moved, declined or cancelled their booking (with the barber's message), and a "rate your visit" reminder when it is marked done.
- **Reminders:** the customer 1 hour before a confirmed booking, the barber 30 minutes before (bookings the barber added included). They are sent by a job that `supabase.sql` schedules every minute with Supabase's pg_cron; if pg_cron cannot be turned on, everything else still works and the file's last line says so. The customer turns this on with **روشن کردن اعلان** after booking or in «نوبت‌های من».

1. Run `supabase.sql` (again, if you set up before this was added). For another Supabase project, first change the address and public key in its `push_config` lines.
2. **Edge Functions → Deploy a new function → Via Editor**. Name it `notify`, replace the sample with everything from `supabase/functions/notify/index.ts`, then **Deploy function**. There are no keys to enter.
3. In the barber app, tap **روشن کردن اعلان** and allow notifications. A test notification follows. Do this on every phone that should be notified.

- **iPhone:** needs iOS 16.4 or newer, and the app must be opened from the Home Screen.
- **Android:** notifications go through Google Play services, so the phone must be able to reach Google.
- Bookings the barber adds do not notify anyone. Signing out turns the barber's notifications off on that phone.
- After updating to a version with new kinds of notification, deploy `notify` again from the same file.
- The message is encrypted for that phone. It holds the customer's name, service and time, which may show on the lock screen.

### What is protected
- A customer can read only their own bookings. Other people's bookings show only as taken times, without names.
- Only accounts in the `barbers` table can open the panel, approve, move, reject or close times.
- The database refuses two bookings for the same time, even at the same instant. A VIP request may overlap a normal booking until the barber approves it and the normal one is moved.
- A customer can have 5 active bookings at once.

### Limits to know
- Phone numbers are not verified.
- A customer who changes phone or clears browser data no longer sees their bookings. The barber still does.
- Someone determined could create many accounts and send fake requests. Supabase offers CAPTCHA protection for sign-ins; the app does not support it yet.

## Customers and the customers' club
Customers sign up once (name and mobile) the first time they open the app, so booking needs no typing.
The barber panel has a **Customers** tab: club members are listed apart from the others. The barber can add,
edit or remove a customer, put them in the club, book for them, and copy the members' numbers for an SMS promotion.
When adding a booking by hand, typing a name or number suggests customers already on the list. Members see a gold
"club member" badge in their app. A number belongs to one customer: if the barber added someone and they later sign up
in the app with the same number, they become the same customer, club membership included.
**Adding many at once:** "+ افزودن گروهی / از مخاطبین" in the Customers tab. On Android (Chrome or the installed app) the barber
picks people straight from the phone's contacts. Anywhere, they can open a contacts file (vCard `.vcf` exported from the phone's
Contacts app, or a CSV such as a Google Contacts export) or paste lines of "name, number". The list is shown first: numbers
already on the list are marked, unreadable rows are skipped, and the barber can tick who to add and put them all in the club.
**Export:** "خروجی فایل (CSV)" saves the whole list (name, number, club, visits, last visit) for Excel or another CRM.
In shared mode this needs the latest `supabase.sql` (run it again; it keeps all data).

## Cancelling, ratings and customer scores
- **Customers** can withdraw a request at any time, and cancel a confirmed booking until 2 hours before it starts (shop time, Asia/Tehran). Closer than that the app says to call the shop. The barber's phone is told.
- **The barber** cancels or declines with «لغو» / «رد», optionally with a message; the customer's phone is told.
- **Ratings:** when the barber marks a booking «انجام شد», the customer can give it 1 to 5 stars and a short comment (for 30 days), from the home screen or «نوبت‌های من». The barber sees the average and the comments in the Customers tab, and each rating in the day view.
- **Customer score (0 to 100), barber only:** how often they come (40 points, full at 10 visits), how rarely they cancel (30 points; a declined booking does not count against them), and the barber's own 1 to 5 stars for the customer (30 points; 3 stars' worth until given). The barber gives stars on the customer's card or on a finished booking; customers never see them. The list can be sorted by score, and the CSV export includes it.

## Working hours and prices
In the barber panel, tab **ساعات و قیمت**:
- **Hours:** pick a day, choose opening and closing time (any half hour, up to midnight) and save it, or apply the same hours to today and the next 3 days (the days customers can book). A day can be closed, or set back to the usual hours. Days not set use `HOURS` in `config.js`. Bookings already made are kept; the panel lists any that fall outside new hours. The database refuses customer bookings outside the day's hours.
- **Prices:** type a new price and save. New bookings use it; bookings already made keep their price, and the day's income uses those.

## Change services, durations or usual hours
Edit `config.js` (`SERVICES`, `HOURS`, `DRINKS`). Its prices are only the starting prices. In shared mode, if you add a service or change its duration or `vip`, make the same change in the list at the top of `supabase.sql` and run it again. Otherwise the database refuses bookings for that service.

## Files
`index.html` customer app · `barber/index.html` barber app · `customer.js`, `barber.js` app logic · `config.js` settings · `store.js` storage and sign-in · `supabase.sql` database and its rules · `supabase/functions/notify/` sends notifications · `sw.js` offline support · `app.css` styles · `icons/`
