# NAILS WITH LOVE — prototype v1

A mobile-first visual and interaction prototype for the Alice manicure booking Mini App.

## Included
- Client flow: service selection, date/time selection, request creation and cancellation.
- Master demo panel: pending/confirmed requests, approve/reject, manually block/unblock one-hour slots.
- Local demo persistence through browser localStorage.
- Responsive layout for phone and desktop.

## Important limitations
- This is a front-end prototype only. The "Master · demo" switch is NOT authentication.
- Data is stored only in the current browser on the current device. It is not shared between client and master devices and can be cleared by the browser.
- No real Telegram bot notifications, Telegram initData validation, backend, database, payments or production security are connected.
- Do not enter real customer personal data or use this prototype for actual bookings.
- Prices and service durations are placeholders based on the current draft and must be confirmed by the master.

## Run
Open index.html in a browser. No build tools or server are required for this prototype.

## Next development step
Replace local demo storage with a server API and persistent database before any real customer launch. Add Telegram Mini App authentication and a separately protected master account.
