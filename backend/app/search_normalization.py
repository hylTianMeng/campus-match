"""Install the MySQL search normalization routine used by recruitment queries."""


def install_search_function(db):
    if db.execute("SELECT 1 FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=DATABASE() AND ROUTINE_NAME='search_text'").fetchone():
        return
    # Normalize full-width ASCII before the server's Unicode-aware LOWER and
    # whitespace folding. Query terms also pass through Python NFKC/casefold.
    replacements = [(chr(code), chr(code - 0xfee0)) for code in range(0xff01, 0xff5f)]
    replacements.extend([('\u3000', ' '), ('ß', 'ss'), ('ﬀ', 'ff'), ('ﬁ', 'fi'), ('ﬂ', 'fl'), ('ﬃ', 'ffi'), ('ﬄ', 'ffl')])
    def literal(value):
        return "CONVERT(0x" + value.encode().hex() + " USING utf8mb4)"
    statements = ['DECLARE result LONGTEXT;', "SET result=COALESCE(input,'');"]
    statements += [f'SET result=REPLACE(result,{literal(source)},{literal(target)});' for source, target in replacements]
    statements += ["RETURN LOWER(TRIM(REGEXP_REPLACE(result,'[[:space:]]+',' ')));"]
    db.execute('CREATE FUNCTION search_text(input LONGTEXT) RETURNS LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DETERMINISTIC NO SQL BEGIN ' + ' '.join(statements) + ' END')
