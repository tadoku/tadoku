package email

import (
	"net/url"
	"strings"
	"time"

	domainmail "github.com/tadoku/tadoku/services/tadoku-api/domain/mail"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

var templateParams = map[domainmail.Template][]string{
	domainmail.AccountRecovery:     {"recovery_url"},
	domainmail.AccountEmailChanged: {"new_email", "changed_at"},
	domainmail.AccountDeleted:      {"deleted_at"},
}

func validate(message domainmail.Message) error {
	params, ok := templateParams[message.Template]
	if !ok {
		return errx.NewInvalidInputError("unknown email template")
	}
	if !domainmail.ValidAddress(message.Recipient) {
		return errx.NewInvalidInputError("invalid email recipient")
	}
	for _, name := range params {
		if strings.TrimSpace(message.Params[name]) == "" {
			return errx.NewInvalidInputError("missing email parameter: " + name)
		}
		if len(message.Params[name]) > 4096 {
			return errx.NewInvalidInputError("email parameter exceeds 4096 bytes: " + name)
		}
	}
	if len(message.Params) != len(params) {
		return errx.NewInvalidInputError("unexpected email parameters")
	}
	switch message.Template {
	case domainmail.AccountRecovery:
		if !allowedRecoveryURL(message.Params["recovery_url"]) {
			return errx.NewInvalidInputError("recovery_url must use an allowed Tadoku host")
		}
	case domainmail.AccountEmailChanged:
		if !domainmail.ValidAddress(message.Params["new_email"]) {
			return errx.NewInvalidInputError("invalid new_email parameter")
		}
		if _, err := time.Parse(time.RFC3339, message.Params["changed_at"]); err != nil {
			return errx.NewInvalidInputError("changed_at must be an RFC3339 timestamp")
		}
	case domainmail.AccountDeleted:
		if _, err := time.Parse(time.RFC3339, message.Params["deleted_at"]); err != nil {
			return errx.NewInvalidInputError("deleted_at must be an RFC3339 timestamp")
		}
	}
	return nil
}

func allowedRecoveryURL(value string) bool {
	parsed, err := url.Parse(value)
	if err != nil || parsed.Scheme != "https" || parsed.User != nil || parsed.Port() != "" {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	for _, base := range []string{"tadoku.app", "tadoku.lab"} {
		if host == base || host == "account."+base || host == "admin."+base || host == "authv2."+base {
			return true
		}
		if base == "tadoku.app" && strings.HasSuffix(host, ".preview."+base) {
			prefix := strings.TrimSuffix(host, ".preview."+base)
			for _, part := range strings.Split(prefix, ".") {
				if part == "" {
					return false
				}
			}
			return true
		}
		if base == "tadoku.lab" && strings.HasSuffix(host, "."+base) {
			prefix := strings.TrimSuffix(host, "."+base)
			labels := strings.Split(prefix, ".")
			if len(labels) == 1 && labels[0] != "" {
				return true
			}
			if len(labels) == 2 && labels[0] != "" && (labels[1] == "account" || labels[1] == "admin" || labels[1] == "authv2") {
				return true
			}
		}
	}
	return false
}
