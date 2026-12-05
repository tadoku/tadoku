package migrationsafety

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	pg_query "github.com/pganalyze/pg_query_go/v6"
	"google.golang.org/protobuf/reflect/protoreflect"
)

var approvedDBObjects = map[string][]string{
	"0004_automate_official_contest.up.sql":                 {"create_official_contest", "create_contest_round"},
	"0050_copy_production_platform_scoring.up.sql":          {"copy_production_platform_scoring"},
	"0051_copy_production_published_pages.up.sql":           {"copy_production_published_pages"},
	"0069_copy_production_platform_scoring_tenant.up.sql":   {"copy_production_platform_scoring"},
	"0069_copy_production_platform_scoring_tenant.down.sql": {"copy_production_platform_scoring"},
	"0076_leaderboard_versions.up.sql": {
		"raise_leaderboard_versions",
		"leaderboard_versions_from_logs", "leaderboard_versions_from_contest_logs",
		"leaderboard_versions_from_contest_registrations", "leaderboard_versions_from_users",
		"leaderboard_versions_from_contests",
		"leaderboard_versions_logs", "leaderboard_versions_contest_logs",
		"leaderboard_versions_contest_registrations", "leaderboard_versions_users",
		"leaderboard_versions_contests",
	},
}

// Query is one statement of an sqlc query file and the identifiers it mentions.
type Query struct {
	File  string
	Names map[string]bool
}

// LoadQueries reads every .sql file under dir.
func LoadQueries(dir string) ([]Query, error) {
	var queries []Query
	err := filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || filepath.Ext(path) != ".sql" {
			return err
		}
		sql, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(dir, path)
		statements, err := pg_query.SplitWithScanner(string(sql), true)
		if err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
		for _, statement := range statements {
			scanned, err := pg_query.Scan(statement)
			if err != nil {
				return fmt.Errorf("%s: %w", path, err)
			}
			names := map[string]bool{}
			previous := pg_query.Token_NUL
			for _, token := range scanned.GetTokens() {
				identifier := token.GetToken() == pg_query.Token_IDENT ||
					token.GetKeywordKind() == pg_query.KeywordKind_UNRESERVED_KEYWORD
				alias := previous == pg_query.Token_AS
				if identifier && !alias {
					name := strings.Trim(statement[token.GetStart():token.GetEnd()], `"`)
					names[strings.ToLower(name)] = true
				}
				previous = token.GetToken()
			}
			queries = append(queries, Query{File: rel, Names: names})
		}
		return nil
	})
	return queries, err
}

const cronJobs = "pg_cron jobs are configured manually with admin credentials, never in migrations; " +
	"see services/tadoku-api/migrations/README.md"

type Finding struct {
	Rule    string
	Line    int
	Message string
}

// Check reports migration patterns that require review before deployment.
// file is the migration's base name; functions and triggers that existed before new ones needed the
// db-object-approved pull request label are approved only in the migration that created them.
// queries are the application's SQL statements, to find dropped names still in use.
func Check(file, sql string, queries []Query) ([]Finding, error) {
	parsed, err := pg_query.Parse(sql)
	if err != nil {
		return nil, fmt.Errorf("parse migration: %w", err)
	}
	scanned, err := pg_query.Scan(sql)
	if err != nil {
		return nil, fmt.Errorf("scan migration: %w", err)
	}
	tokens := scanned.GetTokens()
	next := 0
	var findings []Finding
	for _, raw := range parsed.Stmts {
		for next < len(tokens) && (tokens[next].GetStart() < raw.GetStmtLocation() ||
			tokens[next].GetToken() == pg_query.Token_SQL_COMMENT || tokens[next].GetToken() == pg_query.Token_C_COMMENT) {
			next++
		}
		start := len(sql)
		if next < len(tokens) {
			start = int(tokens[next].GetStart())
		}
		line := 1 + strings.Count(sql[:start], "\n")
		add := func(rule, message string) {
			findings = append(findings, Finding{Rule: rule, Line: line, Message: message})
		}
		stmt := raw.Stmt
		inUse := func(table, column string) {
			for _, query := range queries {
				if query.Names[table] && (column == "" || query.Names[column]) {
					name := strings.Trim(table+"."+column, ".")
					add("dropped-name-in-use", fmt.Sprintf(
						"%s is still used by %s; drop or rename it after the code stops using it", name, query.File))
					return
				}
			}
		}
		if index := stmt.GetIndexStmt(); index != nil && !index.GetConcurrent() {
			add("create-index-without-concurrently", "CREATE INDEX without CONCURRENTLY blocks writes")
		}
		if nonTransactional(stmt) && len(parsed.Stmts) > 1 {
			add("concurrently-inside-transaction",
				"a CONCURRENTLY statement must be the only statement in its migration file")
		}
		if alter := stmt.GetAlterTableStmt(); alter != nil {
			for _, command := range alter.GetCmds() {
				checkAlter(command.GetAlterTableCmd(), add)
				if cmd := command.GetAlterTableCmd(); cmd.GetSubtype() == pg_query.AlterTableType_AT_DropColumn {
					inUse(alter.GetRelation().GetRelname(), cmd.GetName())
				}
			}
		}
		if rename := stmt.GetRenameStmt(); rename != nil {
			add("rename", "RENAME can break code using the old name")
			switch rename.GetRenameType() {
			case pg_query.ObjectType_OBJECT_TABLE:
				inUse(rename.GetRelation().GetRelname(), "")
			case pg_query.ObjectType_OBJECT_COLUMN:
				inUse(rename.GetRelation().GetRelname(), rename.GetSubname())
			}
		}
		if drop := stmt.GetDropStmt(); drop != nil && drop.GetRemoveType() == pg_query.ObjectType_OBJECT_TABLE {
			for _, object := range drop.GetObjects() {
				if names := object.GetList().GetItems(); len(names) > 0 {
					inUse(names[len(names)-1].GetString_().GetSval(), "")
				}
			}
		}
		if nonTransactional(stmt) && len(parsed.Stmts) == 1 && !explainsPartialRun(sql[:start]) {
			add("non-transactional-without-header", "a statement that runs outside a transaction needs a leading "+
				"comment that says why it runs \"outside a transaction\", how to \"detect\" or \"inspect\" a "+
				"partial run and how to \"repair\" it")
		}
		if name := dbObject(stmt); name != "" && !slices.Contains(approvedDBObjects[file], name) {
			add("db-object", "creating a function, procedure or trigger needs the db-object-approved pull request "+
				"label; keep business behavior in the application")
		}
		walk(stmt.ProtoReflect(), func(node protoreflect.ProtoMessage) {
			switch node := node.(type) {
			case *pg_query.RangeVar:
				if node.GetSchemaname() == "cron" {
					add("cron", cronJobs)
				}
			case *pg_query.FuncCall:
				if names := node.GetFuncname(); len(names) > 1 && names[0].GetString_().GetSval() == "cron" {
					add("cron", cronJobs)
				}
			case *pg_query.CreateExtensionStmt:
				if node.GetExtname() == "pg_cron" {
					add("cron", "pg_cron is installed manually in the tadoku database, never in migrations")
				}
			case *pg_query.InsertStmt:
				if node.GetRelation().GetRelname() == "jobs" &&
					node.GetOnConflictClause().GetAction() == pg_query.OnConflictAction_ONCONFLICT_UPDATE {
					add("jobs-rewrite", "stored jobs are never rewritten: add a new job version and let the old "+
						"one drain")
				}
			case *pg_query.MergeStmt:
				for _, clause := range node.GetMergeWhenClauses() {
					command := clause.GetMergeWhenClause().GetCommandType()
					if node.GetRelation().GetRelname() == "jobs" &&
						(command == pg_query.CmdType_CMD_UPDATE || command == pg_query.CmdType_CMD_DELETE) {
						add("jobs-rewrite", "stored jobs are never rewritten or deleted by migrations")
						break
					}
				}
			case *pg_query.UpdateStmt:
				if node.GetRelation().GetRelname() == "jobs" {
					add("jobs-rewrite", "stored jobs are never rewritten: add a new job version and let the old "+
						"one drain")
				}
			case *pg_query.DeleteStmt:
				if node.GetRelation().GetRelname() == "jobs" {
					add("jobs-rewrite", "stored jobs are never deleted by migrations: failed rows stay as history "+
						"and replay lineage")
				}
			}
		})
		for _, arg := range stmt.GetDoStmt().GetArgs() {
			if option := arg.GetDefElem(); option.GetDefname() == "as" {
				if err := checkBlock(option.GetArg().GetString_().GetSval(), add); err != nil {
					add("unparsed-block", fmt.Sprintf("cannot scan the DO block: %v", err))
				}
			}
		}
		if stmt.GetCreateRoleStmt() != nil ||
			stmt.GetAlterRoleStmt() != nil ||
			stmt.GetAlterRoleSetStmt() != nil ||
			stmt.GetGrantStmt().GetIsGrant() ||
			stmt.GetGrantRoleStmt().GetIsGrant() ||
			stmt.GetAlterDefaultPrivilegesStmt().GetAction().GetIsGrant() {
			add("role-or-grant", "roles and grants come from the production infrastructure hook, not migrations")
		}
		if stmt.GetTruncateStmt() != nil {
			add("truncate", "TRUNCATE takes an exclusive table lock")
		}
		if stmt.GetClusterStmt() != nil || vacuumFull(stmt.GetVacuumStmt()) {
			add("rewrite-command", "CLUSTER or VACUUM FULL rewrites table storage")
		}
	}
	return findings, nil
}

// checkBlock scans the PL/pgSQL body of a DO block, which the parser keeps as a string, and the string
// literals in it, which may be dynamic SQL, for functions, triggers, jobs rewrites, pg_cron calls and grants.
func checkBlock(body string, add func(string, string)) error {
	scanned, err := pg_query.Scan(body)
	if err != nil {
		return err
	}
	var tokens []*pg_query.ScanToken
	for _, token := range scanned.GetTokens() {
		if token.GetToken() != pg_query.Token_SQL_COMMENT && token.GetToken() != pg_query.Token_C_COMMENT {
			tokens = append(tokens, token)
		}
	}
	kind := func(i int) pg_query.Token {
		if i < len(tokens) {
			return tokens[i].GetToken()
		}
		return pg_query.Token_NUL
	}
	text := func(i int) string {
		return strings.ToLower(strings.Trim(body[tokens[i].GetStart():tokens[i].GetEnd()], `"`))
	}
	relation := func(i int) string {
		if kind(i) == pg_query.Token_ONLY {
			i++
		}
		for kind(i+1) == pg_query.Token_ASCII_46 {
			i += 2
		}
		if i < len(tokens) {
			return text(i)
		}
		return ""
	}
	for i := range tokens {
		switch {
		case kind(i) == pg_query.Token_UPDATE && relation(i+1) == "jobs",
			kind(i) == pg_query.Token_DELETE_P && kind(i+1) == pg_query.Token_FROM && relation(i+2) == "jobs":
			add("jobs-rewrite", "stored jobs are never rewritten or deleted by migrations")
		case kind(i) == pg_query.Token_IDENT && text(i) == "cron" && kind(i+1) == pg_query.Token_ASCII_46:
			add("cron", cronJobs)
		case kind(i) == pg_query.Token_GRANT,
			kind(i) == pg_query.Token_ROLE && i > 0 &&
				(kind(i-1) == pg_query.Token_CREATE || kind(i-1) == pg_query.Token_ALTER):
			add("role-or-grant", "roles and grants come from the production infrastructure hook, not migrations")
		case kind(i) == pg_query.Token_CREATE && createsDBObject(kind, i+1):
			add("db-object", "creating a function, procedure or trigger needs the db-object-approved pull request "+
				"label; keep business behavior in the application")
		case kind(i) == pg_query.Token_SCONST:
			_ = checkBlock(unquote(body[tokens[i].GetStart():tokens[i].GetEnd()]), add)
		}
	}
	return nil
}

func createsDBObject(kind func(int) pg_query.Token, i int) bool {
	if kind(i) == pg_query.Token_OR && kind(i+1) == pg_query.Token_REPLACE {
		i += 2
	}
	if kind(i) == pg_query.Token_CONSTRAINT || kind(i) == pg_query.Token_EVENT {
		i++
	}
	return kind(i) == pg_query.Token_FUNCTION ||
		kind(i) == pg_query.Token_PROCEDURE ||
		kind(i) == pg_query.Token_TRIGGER
}

// unquote returns the contents of a quoted, escape or dollar-quoted string literal.
func unquote(literal string) string {
	if strings.HasPrefix(literal, "$") {
		tag := literal[:strings.Index(literal[1:], "$")+2]
		return strings.TrimSuffix(strings.TrimPrefix(literal, tag), tag)
	}
	literal = strings.TrimLeft(literal, "eE")
	return strings.ReplaceAll(strings.Trim(literal, "'"), "''", "'")
}

func checkAlter(cmd *pg_query.AlterTableCmd, add func(string, string)) {
	if cmd == nil {
		return
	}
	switch cmd.GetSubtype() {
	case pg_query.AlterTableType_AT_AddColumn:
		column := cmd.GetDef().GetColumnDef()
		notNull, filled := false, serial(column.GetTypeName())
		for _, node := range column.GetConstraints() {
			constraint := node.GetConstraint()
			switch constraint.GetContype() {
			case pg_query.ConstrType_CONSTR_NOTNULL, pg_query.ConstrType_CONSTR_PRIMARY:
				notNull = true
			case pg_query.ConstrType_CONSTR_DEFAULT, pg_query.ConstrType_CONSTR_IDENTITY, pg_query.ConstrType_CONSTR_GENERATED:
				filled = true
			}
			checkConstraint(constraint, add)
		}
		if notNull && !filled {
			add("add-column-not-null-without-default", "ADD COLUMN NOT NULL without a default breaks inserts from application versions that omit the column")
		}
	case pg_query.AlterTableType_AT_AlterColumnType:
		add("alter-column-type", "ALTER COLUMN TYPE can rewrite the table")
	case pg_query.AlterTableType_AT_AddConstraint:
		checkConstraint(cmd.GetDef().GetConstraint(), add)
	case pg_query.AlterTableType_AT_SetNotNull:
		add("set-not-null", "SET NOT NULL can scan the table")
	case pg_query.AlterTableType_AT_DropColumn:
		add("drop-column", "DROP COLUMN can break code using the old column")
	}
}

func checkConstraint(constraint *pg_query.Constraint, add func(string, string)) {
	switch constraint.GetContype() {
	case pg_query.ConstrType_CONSTR_DEFAULT:
		if !literal(constraint.GetRawExpr()) {
			add("add-column-expression-default", "ADD COLUMN with an expression default can rewrite existing rows")
		}
	case pg_query.ConstrType_CONSTR_FOREIGN:
		if !constraint.GetSkipValidation() {
			add("foreign-key-validates-immediately", "adding a foreign key without NOT VALID scans existing rows")
		}
	case pg_query.ConstrType_CONSTR_UNIQUE:
		if constraint.GetIndexname() == "" {
			add("unique-constraint", "adding UNIQUE directly builds a backing index")
		}
	}
}

func serial(typeName *pg_query.TypeName) bool {
	names := typeName.GetNames()
	return len(names) == 1 && slices.Contains([]string{"smallserial", "serial", "bigserial", "serial2", "serial4", "serial8"}, names[0].GetString_().GetSval())
}

func literal(node *pg_query.Node) bool {
	if node.GetAConst() != nil {
		return true
	}
	if cast := node.GetTypeCast(); cast != nil {
		return literal(cast.GetArg())
	}
	return false
}

func vacuumFull(stmt *pg_query.VacuumStmt) bool {
	for _, node := range stmt.GetOptions() {
		option := node.GetDefElem()
		if option.GetDefname() != "full" {
			continue
		}
		arg := option.GetArg()
		if value := arg.GetString_(); value != nil {
			return !strings.EqualFold(value.GetSval(), "false") && !strings.EqualFold(value.GetSval(), "off")
		}
		if value := arg.GetInteger(); value != nil {
			return value.GetIval() != 0
		}
		return true
	}
	return false
}

func nonTransactional(stmt *pg_query.Node) bool {
	if stmt.GetIndexStmt().GetConcurrent() || stmt.GetDropStmt().GetConcurrent() {
		return true
	}
	for _, node := range stmt.GetReindexStmt().GetParams() {
		if node.GetDefElem().GetDefname() == "concurrently" {
			return true
		}
	}
	return false
}

func explainsPartialRun(header string) bool {
	header = strings.ToLower(header)
	return strings.Contains(header, "outside a transaction") &&
		(strings.Contains(header, "detect") || strings.Contains(header, "inspect")) &&
		strings.Contains(header, "repair")
}

// dbObject returns the name of the function, procedure or trigger stmt creates.
func dbObject(stmt *pg_query.Node) string {
	if function := stmt.GetCreateFunctionStmt(); function != nil {
		names := function.GetFuncname()
		return names[len(names)-1].GetString_().GetSval()
	}
	if trigger := stmt.GetCreateTrigStmt(); trigger != nil {
		return trigger.GetTrigname()
	}
	return stmt.GetCreateEventTrigStmt().GetTrigname()
}

func walk(message protoreflect.Message, visit func(protoreflect.ProtoMessage)) {
	visit(message.Interface())
	message.Range(func(field protoreflect.FieldDescriptor, value protoreflect.Value) bool {
		switch {
		case field.IsList() && field.Message() != nil:
			for i := range value.List().Len() {
				walk(value.List().Get(i).Message(), visit)
			}
		case !field.IsMap() && field.Message() != nil:
			walk(value.Message(), visit)
		}
		return true
	})
}
