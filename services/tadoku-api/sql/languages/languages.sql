-- name: ListLanguages :many
select code, name
from languages
order by name asc, code asc;

-- name: ListLanguageNames :many
select code, name
from languages
where code = any(sqlc.arg(codes)::text[]);

-- name: LanguagesExist :one
select count(distinct languages.code) = count(distinct requested.code)
from unnest(sqlc.arg(codes)::varchar[]) as requested(code)
left join languages using (code);

-- name: CreateLanguage :exec
insert into languages (code, name)
values (sqlc.arg(code), sqlc.arg(name));

-- name: UpdateLanguage :execrows
update languages
set name = sqlc.arg(name)
where code = sqlc.arg(code);
