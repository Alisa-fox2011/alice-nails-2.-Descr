import json
import re
import sqlite3
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKER = (ROOT / "worker.js").read_text(encoding="utf-8")
SCHEMA = (ROOT / "schema.sql").read_text(encoding="utf-8")
MATCH = re.search(r'const sql=("(?:\\\\.|[^"\\\\])*");', WORKER)
if not MATCH:
    raise RuntimeError("Atomic booking SQL statement was not found in worker.js")
BOOKING_SQL = json.loads(MATCH.group(1))


class BookingSqliteTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.executescript(SCHEMA)
        self.db.execute(
            "INSERT INTO services(id,name,price_rub,duration_minutes,is_active) VALUES(1,'Manicure',100,90,1)"
        )
        self.db.execute(
            "UPDATE weekly_schedule SET is_working=1,start_time='10:00',end_time='18:00' WHERE weekday=0"
        )

    def tearDown(self):
        self.db.close()

    def insert(self, booking_id, start_hour=10, start_minute=0, duration=90, telegram_user_id="111222333"):
        start = f"2099-01-05T{start_hour:02d}:{start_minute:02d}:00.000Z"
        from datetime import datetime, timedelta
        start_dt = datetime.fromisoformat(start.replace("Z", "+00:00"))
        end = (start_dt + timedelta(minutes=duration)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        local_minute = start_hour * 60 + start_minute
        start_time = f"{start_hour:02d}:{start_minute:02d}"
        end_dt = start_dt + timedelta(minutes=duration)
        end_time = f"{end_dt.hour:02d}:{end_dt.minute:02d}"
        args = (
            booking_id, 1, "Test Client", "123456789", start, end, telegram_user_id,
            1, duration, "2099-01-05", start_time, end_time,
            local_minute, "2099-01-05", "2099-01-05", start_time, end_time,
            local_minute, end, start
        )
        return self.db.execute(BOOKING_SQL, args).fetchone()

    def test_valid_slot_is_inserted(self):
        row = self.insert("valid")
        self.assertIsNotNone(row)
        self.assertEqual(row[3], "pending")

    def test_closed_date_exception_overrides_weekly_hours(self):
        self.db.execute(
            "INSERT INTO schedule_exceptions(exception_date,is_working,note) VALUES('2099-01-05',0,'Closed')"
        )
        self.assertIsNone(self.insert("closed-exception"))

    def test_open_date_exception_can_override_closed_weekly_day(self):
        self.db.execute(
            "UPDATE weekly_schedule SET is_working=0,start_time=NULL,end_time=NULL WHERE weekday=0"
        )
        self.db.execute(
            "INSERT INTO schedule_exceptions(exception_date,is_working,start_time,end_time,note) VALUES('2099-01-05',1,'12:00','16:00','Special hours')"
        )
        self.assertIsNotNone(self.insert("open-exception", 12, 0))

    def test_slot_must_align_to_workday_start_in_thirty_minute_steps(self):
        self.assertIsNotNone(self.insert("half-hour", 10, 30))
        self.assertIsNone(self.insert("off-grid", 10, 15))

    def test_service_must_fit_inside_working_hours(self):
        self.assertIsNone(self.insert("too-late", 17, 0))

    def test_overlapping_active_booking_is_rejected(self):
        self.assertIsNotNone(self.insert("first"))
        self.assertIsNone(self.insert("overlap", 11, 0))

    def test_cancelled_booking_does_not_block_slot(self):
        self.assertIsNotNone(self.insert("first"))
        self.db.execute("UPDATE bookings SET status='cancelled' WHERE id='first'")
        self.assertIsNotNone(self.insert("after-cancel", 11, 0))

    def test_unlisted_client_can_book_but_inactive_service_is_rejected(self):
        row = self.insert("unlisted-client", telegram_user_id="111222333")
        self.assertIsNotNone(row)
        saved_user = self.db.execute(
            "SELECT telegram_user_id FROM bookings WHERE id='unlisted-client'"
        ).fetchone()
        self.assertEqual(saved_user[0], "111222333")
        self.assertIsNone(self.db.execute(
            "SELECT 1 FROM allowed_clients WHERE telegram_user_id='111222333'"
        ).fetchone())
        self.db.execute("UPDATE services SET is_active=0")
        self.assertIsNone(self.insert("inactive-service", telegram_user_id="444555666"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
