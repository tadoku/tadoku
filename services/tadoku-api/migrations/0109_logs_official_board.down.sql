-- Run outside a transaction so writes can continue while the index drops.
drop index concurrently logs_official_board;
