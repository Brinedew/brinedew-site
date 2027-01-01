-- B-1397: the caretaker panel keeps Tags only and prose stays the workstation's
-- intermediate. The on-site taggerizer (Tags from prose / prose from Tags) is
-- gone with the editor buttons, so its per-day call counter goes too.
--
-- Online: the installed Worker only reads and upserts this table from the
-- retired /taggerize route, which nothing calls once the module is removed;
-- DROP TABLE IF EXISTS leaves any older deploy that still loads the module
-- answering 500 from that one route, never touching readers or saves.
DROP TABLE IF EXISTS icono_taggerizer_daily_calls;
