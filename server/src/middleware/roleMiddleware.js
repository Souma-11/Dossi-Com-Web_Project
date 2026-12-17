/**
 * Middleware RBAC — Contrôle d'accès basé sur les rôles.
 * Vérifie que l'utilisateur connecté possède l'un des rôles requis.
 * Doit impérativement être placé APRÈS verifyToken.
 *
 * Supporte 2 syntaxes :
 * 1. Tableau : checkRole(['infirmier', 'responsable'])
 * 2. Arguments séparés : checkRole('medecin', 'responsable')
 *
 * @param {...(string|string[])} roles
 */
const checkRole = (...roles) => {
  const normalizedRoles = roles
    .flat()
    .filter((role) => typeof role === 'string')
    .map((role) => role.trim().toLowerCase())
    .filter(Boolean);

  if (normalizedRoles.length === 0) {
    throw new Error('checkRole requiert au moins un rôle valide.');
  }

  const allowedRoles = new Set(normalizedRoles);

  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Accès refusé. Utilisateur non authentifié.',
      });
    }

    const userRole =
      typeof req.user.role === 'string'
        ? req.user.role.trim().toLowerCase()
        : '';

    if (!userRole || !allowedRoles.has(userRole)) {
      if (process.env.NODE_ENV !== 'production') {
        console.warn(
          `RBAC 403 sur ${req.method} ${req.originalUrl} — requis: [${[...allowedRoles].join(', ')}], reçu: '${userRole || 'aucun'}'`
        );
      }

      return res.status(403).json({
        success: false,
        message: 'Accès interdit. Permissions insuffisantes pour cette action.',
      });
    }

    return next();
  };
};

module.exports = {
  checkRole,
  requireRole: checkRole, // Alias pour rétrocompatibilité
};