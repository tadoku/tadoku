package migrationsafety

import (
	"math"
	"strconv"
	"strings"

	pg_query "github.com/pganalyze/pg_query_go/v6"
	"google.golang.org/protobuf/reflect/protoreflect"
)

type lockState struct {
	sessionLockTimeout bool
	committedSession   bool
	txnLockTimeout     *bool
	holdingAlterLock   bool
}

func (s *lockState) clone() *lockState {
	cp := *s
	if s.txnLockTimeout != nil {
		v := *s.txnLockTimeout
		cp.txnLockTimeout = &v
	}
	return &cp
}

func (s *lockState) mergeBranch(branch *lockState) {
	if branch.holdingAlterLock {
		s.holdingAlterLock = true
	}
	if !branch.hasLockTimeout() {
		s.sessionLockTimeout = false
		s.txnLockTimeout = nil
	}
}

func (s *lockState) hasLockTimeout() bool {
	if s.txnLockTimeout != nil {
		return *s.txnLockTimeout
	}
	return s.sessionLockTimeout
}

func (s *lockState) setLockTimeout(positive, local bool) {
	if local {
		s.txnLockTimeout = &positive
		return
	}
	s.sessionLockTimeout = positive
	s.txnLockTimeout = nil
}

func (s *lockState) beginTransaction() {
	s.committedSession = s.sessionLockTimeout
	s.txnLockTimeout = nil
}

func (s *lockState) commitTransaction() {
	s.committedSession = s.sessionLockTimeout
	s.txnLockTimeout = nil
	s.holdingAlterLock = false
}

func (s *lockState) rollbackTransaction() {
	s.sessionLockTimeout = s.committedSession
	s.txnLockTimeout = nil
	s.holdingAlterLock = false
}

func updateTransactionState(stmt *pg_query.Node, state *lockState) {
	if tx := stmt.GetTransactionStmt(); tx != nil {
		switch tx.GetKind() {
		case pg_query.TransactionStmtKind_TRANS_STMT_BEGIN,
			pg_query.TransactionStmtKind_TRANS_STMT_START:
			state.beginTransaction()
		case pg_query.TransactionStmtKind_TRANS_STMT_COMMIT:
			state.commitTransaction()
		case pg_query.TransactionStmtKind_TRANS_STMT_ROLLBACK:
			state.rollbackTransaction()
		}
		return
	}
	if vs := stmt.GetVariableSetStmt(); vs != nil {
		if vs.GetKind() == pg_query.VariableSetKind_VAR_RESET_ALL {
			state.setLockTimeout(false, false)
			return
		}
		if !strings.EqualFold(vs.GetName(), "lock_timeout") {
			return
		}
		switch vs.GetKind() {
		case pg_query.VariableSetKind_VAR_SET_VALUE:
			positive := len(vs.GetArgs()) == 1 && positiveTimeout(vs.GetArgs()[0])
			state.setLockTimeout(positive, vs.GetIsLocal())
		case pg_query.VariableSetKind_VAR_SET_DEFAULT, pg_query.VariableSetKind_VAR_RESET:
			state.setLockTimeout(false, vs.GetIsLocal())
		}
		return
	}
	sel := stmt.GetSelectStmt()
	if sel == nil ||
		sel.GetOp() != pg_query.SetOperation_SETOP_NONE ||
		len(sel.GetFromClause()) > 0 ||
		sel.GetWhereClause() != nil ||
		sel.GetLimitCount() != nil ||
		sel.GetLimitOffset() != nil ||
		sel.GetWithClause() != nil ||
		len(sel.GetGroupClause()) > 0 ||
		sel.GetHavingClause() != nil {
		return
	}
	for _, target := range sel.GetTargetList() {
		call := target.GetResTarget().GetVal().GetFuncCall()
		if call == nil || !isSetConfigCall(call) || len(call.GetArgs()) != 3 {
			continue
		}
		name, ok := stringLiteral(call.GetArgs()[0])
		if !ok || !strings.EqualFold(name, "lock_timeout") {
			continue
		}
		isLocal, ok := boolLiteral(call.GetArgs()[2])
		if !ok {
			continue
		}
		state.setLockTimeout(positiveTimeout(call.GetArgs()[1]), isLocal)
	}
}

func isSetConfigCall(call *pg_query.FuncCall) bool {
	names := call.GetFuncname()
	if len(names) == 1 {
		return strings.EqualFold(names[0].GetString_().GetSval(), "set_config")
	}
	return len(names) == 2 &&
		strings.EqualFold(names[0].GetString_().GetSval(), "pg_catalog") &&
		strings.EqualFold(names[1].GetString_().GetSval(), "set_config")
}

func stringLiteral(node *pg_query.Node) (string, bool) {
	if cast := node.GetTypeCast(); cast != nil {
		return stringLiteral(cast.GetArg())
	}
	if sval := node.GetAConst().GetSval(); sval != nil {
		return sval.GetSval(), true
	}
	return "", false
}

func boolLiteral(node *pg_query.Node) (bool, bool) {
	if cast := node.GetTypeCast(); cast != nil {
		return boolLiteral(cast.GetArg())
	}
	if bval := node.GetAConst().GetBoolval(); bval != nil {
		return bval.GetBoolval(), true
	}
	if sval := node.GetAConst().GetSval(); sval != nil {
		switch strings.ToLower(strings.TrimSpace(sval.GetSval())) {
		case "t", "true", "on", "1":
			return true, true
		case "f", "false", "off", "0":
			return false, true
		}
	}
	return false, false
}

func positiveTimeout(node *pg_query.Node) bool {
	if cast := node.GetTypeCast(); cast != nil {
		return positiveTimeout(cast.GetArg())
	}
	c := node.GetAConst()
	if c == nil {
		return false
	}
	if ival := c.GetIval(); ival != nil {
		return ival.GetIval() > 0
	}
	if fval := c.GetFval(); fval != nil {
		v, err := strconv.ParseFloat(fval.GetFval(), 64)
		return err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) && v >= 1
	}
	sval := c.GetSval()
	if sval == nil {
		return false
	}
	raw := strings.TrimSpace(sval.GetSval())
	i := 0
	if i < len(raw) && raw[i] == '+' {
		i++
	}
	numStart := i
	hasDot := false
	for i < len(raw) {
		ch := raw[i]
		if ch >= '0' && ch <= '9' {
			i++
		} else if ch == '.' && !hasDot {
			hasDot = true
			i++
		} else {
			break
		}
	}
	if i == numStart {
		return false
	}
	v, err := strconv.ParseFloat(raw[numStart:i], 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || v <= 0 {
		return false
	}
	unitMs := map[string]float64{
		"":    1,
		"us":  0.001,
		"ms":  1,
		"s":   1000,
		"min": 60_000,
		"h":   3_600_000,
		"d":   86_400_000,
	}
	mult, ok := unitMs[strings.TrimSpace(raw[i:])]
	return ok && v*mult >= 1
}

func takesTableLock(stmt *pg_query.Node) bool {
	if nonTransactional(stmt) {
		return false
	}
	if stmt.GetAlterTableStmt() != nil ||
		stmt.GetIndexStmt() != nil ||
		stmt.GetTruncateStmt() != nil ||
		stmt.GetLockStmt() != nil ||
		stmt.GetClusterStmt() != nil ||
		stmt.GetReindexStmt() != nil ||
		stmt.GetCreateTrigStmt() != nil ||
		stmt.GetRuleStmt() != nil ||
		stmt.GetCreatePolicyStmt() != nil ||
		stmt.GetAlterPolicyStmt() != nil ||
		vacuumFull(stmt.GetVacuumStmt()) {
		return true
	}
	if rmv := stmt.GetRefreshMatViewStmt(); rmv != nil && !rmv.GetConcurrent() {
		return true
	}
	if create := stmt.GetCreateStmt(); create != nil && createTableHasForeignKey(create) {
		return true
	}
	if aos := stmt.GetAlterObjectSchemaStmt(); aos != nil {
		switch aos.GetObjectType() {
		case pg_query.ObjectType_OBJECT_TABLE, pg_query.ObjectType_OBJECT_MATVIEW:
			return true
		}
	}
	if drop := stmt.GetDropStmt(); drop != nil {
		switch drop.GetRemoveType() {
		case pg_query.ObjectType_OBJECT_TABLE,
			pg_query.ObjectType_OBJECT_INDEX,
			pg_query.ObjectType_OBJECT_TRIGGER,
			pg_query.ObjectType_OBJECT_RULE,
			pg_query.ObjectType_OBJECT_POLICY,
			pg_query.ObjectType_OBJECT_MATVIEW:
			return true
		}
	}
	if rename := stmt.GetRenameStmt(); rename != nil {
		switch rename.GetRenameType() {
		case pg_query.ObjectType_OBJECT_TABLE,
			pg_query.ObjectType_OBJECT_COLUMN,
			pg_query.ObjectType_OBJECT_INDEX,
			pg_query.ObjectType_OBJECT_TABCONSTRAINT,
			pg_query.ObjectType_OBJECT_TRIGGER,
			pg_query.ObjectType_OBJECT_POLICY,
			pg_query.ObjectType_OBJECT_MATVIEW,
			pg_query.ObjectType_OBJECT_RULE:
			return true
		}
	}
	return false
}

func createTableHasForeignKey(stmt *pg_query.CreateStmt) bool {
	found := false
	walk(stmt.ProtoReflect(), func(node protoreflect.ProtoMessage) {
		if c, ok := node.(*pg_query.Constraint); ok && c.GetContype() == pg_query.ConstrType_CONSTR_FOREIGN {
			found = true
		}
	})
	return found
}

func acquiresAlterTableLock(stmt *pg_query.Node) bool {
	if nonTransactional(stmt) {
		return false
	}
	if stmt.GetAlterTableStmt() != nil {
		return true
	}
	if rename := stmt.GetRenameStmt(); rename != nil {
		switch rename.GetRenameType() {
		case pg_query.ObjectType_OBJECT_TABLE,
			pg_query.ObjectType_OBJECT_COLUMN,
			pg_query.ObjectType_OBJECT_TABCONSTRAINT:
			return true
		}
	}
	return false
}

func isBackfillStatement(stmt *pg_query.Node) bool {
	found := false
	walk(stmt.ProtoReflect(), func(node protoreflect.ProtoMessage) {
		if found {
			return
		}
		switch node := node.(type) {
		case *pg_query.UpdateStmt, *pg_query.MergeStmt:
			found = true
		case *pg_query.CreateTableAsStmt:
			if !node.GetInto().GetSkipData() {
				found = true
			}
		case *pg_query.SelectStmt:
			if node.GetIntoClause() != nil {
				found = true
			}
		case *pg_query.InsertStmt:
			sel := node.GetSelectStmt().GetSelectStmt()
			if sel != nil && len(sel.GetValuesLists()) == 0 {
				found = true
			}
		}
	})
	return found
}
