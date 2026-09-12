/*
 * Reads the optional "acting company" header sent by the top-bar company
 * switcher. It's only a *focus* hint — companyScopeWhere() verifies the user
 * actually has access before narrowing, so this can never grant extra visibility.
 */
export function actingCompany(req, _res, next) {
  const id = req.get('X-Acting-Company');
  req.actingCompanyId = id && id !== 'ALL' ? id : null;
  next();
}
