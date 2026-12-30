package main

import (
	"context"
	"fmt"
	"os"

	"github.com/jackc/pgx/v5"
)

// One set per command, under run's exclusive host lock. An attempt measures several
// pairs of clones. Its nested collectors must never recover the active attempt.
type measurementClones struct {
	admin *pgx.Conn
}

// start excludes copies adopted as inputs from this and all later cleanups.
func (c *measurementClones) start(ctx context.Context, inputs ...string) error {
	if c.admin != nil {
		return nil
	}
	admin, err := connect(ctx, localDSN, "postgres", "postgres")
	if err != nil {
		return err
	}
	_, err = admin.Exec(ctx, `create table if not exists public.queryclimb_clones (
		db_name name primary key, db_oid oid not null)`)
	if err == nil {
		_, err = admin.Exec(ctx, `delete from public.queryclimb_clones where db_name::text = any($1)`, inputs)
	}
	if err != nil {
		admin.Close(ctx)
		return err
	}
	c.admin = admin
	c.cleanup(ctx)
	return nil
}

// create registers the new database before table setup, which may itself be interrupted.
func (c *measurementClones) create(ctx context.Context, template, name string) error {
	if err := copyDatabase(ctx, c.admin, template, name); err != nil {
		return err
	}
	_, err := c.admin.Exec(ctx, `insert into public.queryclimb_clones (db_name, db_oid)
		values ($1, (select oid from pg_database where datname = $1))`, name)
	if err != nil {
		return err
	}
	return prepareClone(ctx, name)
}

func (c *measurementClones) close(ctx context.Context) {
	if c.admin != nil {
		ctx = context.WithoutCancel(ctx)
		defer c.admin.Close(ctx)
		c.cleanup(ctx)
	}
}

func (c *measurementClones) cleanup(ctx context.Context) {
	var names []string
	err := c.admin.QueryRow(ctx, "select array_agg(db_name::text) from public.queryclimb_clones").Scan(&names)
	if err != nil {
		fmt.Fprintln(os.Stderr, "cannot read measurement clones:", err)
		return
	}
	for _, name := range names {
		if err := c.remove(ctx, name); err != nil {
			fmt.Fprintln(os.Stderr, "retained measurement clone:", name, err)
		}
	}
}

func (c *measurementClones) remove(ctx context.Context, name string) error {
	var matches bool
	err := c.admin.QueryRow(ctx, `select exists (
		select from public.queryclimb_clones c join pg_database d on d.oid = c.db_oid and d.datname = c.db_name
		where c.db_name = $1 and starts_with(d.datname, 'qc_attempt_')
		  and d.datdba = 'tadoku_owner'::regrole)`, name).Scan(&matches)
	if err != nil {
		return err
	}
	if matches {
		if _, err := c.admin.Exec(ctx, "drop database "+pgx.Identifier{name}.Sanitize()); err != nil {
			return err
		}
	}
	_, err = c.admin.Exec(ctx, "delete from public.queryclimb_clones where db_name = $1", name)
	return err
}
