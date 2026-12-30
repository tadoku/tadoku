package main

import (
	"context"
	"crypto/rand"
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
		db_name name primary key, owner_oid oid not null, db_oid oid)`)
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
// Each copy has a distinct owner. The migration user inherits its database rights.
func (c *measurementClones) create(ctx context.Context, template, name string) error {
	owner := "qc_clone_" + rand.Text()
	err := pgx.BeginFunc(ctx, c.admin, func(tx pgx.Tx) error {
		stmt := "create role " + pgx.Identifier{owner}.Sanitize() + " nologin role tadoku_owner"
		if _, err := tx.Exec(ctx, stmt); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `insert into public.queryclimb_clones (db_name, owner_oid)
			values ($1, (select oid from pg_roles where rolname = $2))`, name, owner)
		return err
	})
	if err != nil {
		return err
	}
	if err := copyDatabase(ctx, c.admin, template, name, owner); err != nil {
		return err
	}
	var oid uint32
	err = c.admin.QueryRow(ctx, `update public.queryclimb_clones c set db_oid = d.oid
		from pg_database d where c.db_name = $1 and d.datname = c.db_name and d.datdba = c.owner_oid
		returning d.oid`, name).Scan(&oid)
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

// remove runs DROP DATABASE as the copy's owner. PostgreSQL checks ownership under
// the database lock, even if the name changed hands while waiting. Renamed copies keep their roles.
func (c *measurementClones) remove(ctx context.Context, name string) error {
	var owner string
	var matches, ownsDatabase bool
	err := c.admin.QueryRow(ctx, `select r.rolname,
		exists (select from pg_database where oid = c.db_oid and datname = c.db_name and datdba = r.oid),
		exists (select from pg_database where datdba = r.oid)
		from public.queryclimb_clones c join pg_roles r on r.oid = c.owner_oid
		where c.db_name = $1 and starts_with(c.db_name, 'qc_attempt_') and starts_with(r.rolname, 'qc_clone_')`,
		name).Scan(&owner, &matches, &ownsDatabase)
	if err != nil {
		return err
	}
	role := pgx.Identifier{owner}.Sanitize()
	if matches {
		conn, err := connect(ctx, localDSN, "postgres", "postgres")
		if err != nil {
			return err
		}
		defer conn.Close(ctx)
		if _, err := conn.Exec(ctx, "set role "+role); err != nil {
			return err
		}
		if _, err := conn.Exec(ctx, "drop database "+pgx.Identifier{name}.Sanitize()); err != nil {
			return err
		}
	}
	return pgx.BeginFunc(ctx, c.admin, func(tx pgx.Tx) error {
		if matches || !ownsDatabase {
			if _, err := tx.Exec(ctx, "drop role "+role); err != nil {
				return err
			}
		}
		_, err := tx.Exec(ctx, "delete from public.queryclimb_clones where db_name = $1", name)
		return err
	})
}
