const db = require('../config/db');
const { emitEvent } = require('../socket/socket');

const ALLOWED_STATUTS = new Set(['libre', 'occupe', 'nettoyage', 'maintenance']);

const createHttpError = (status, message) => {
  const err = new Error(message);
  err.status = status;
  return err;
};

const isValidId = (value) => {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 && trimmed.length <= 64;
  }
  return false;
};

const normalizeId = (value) => (typeof value === 'string' ? value.trim() : value);

const fetchLitsQuery = `
  SELECT
    l.id, l.code_box, l.zone, l.statut, l.patient_affecte,
    p.id AS p_id, p.numero_dossier, p.nom AS p_nom, p.prenom AS p_prenom,
    EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_naissance))::int AS p_age,
    p.sexe AS p_sexe,
    d.id AS d_id, d.statut AS d_statut, d.priorite, d.motif_admission, d.constantes
  FROM lits l
  LEFT JOIN patients p ON l.patient_affecte = p.id
  LEFT JOIN LATERAL (
    SELECT id, statut, priorite, motif_admission, constantes
    FROM dossiers_urgence
    WHERE patient_id = p.id AND statut != 'sorti'
    ORDER BY date_admission DESC
    LIMIT 1
  ) d ON true
`;

const formatLit = (row, { includeClinical = true } = {}) => ({
  _id: String(row.id),
  id: row.id,
  numeroBox: row.code_box,
  service: row.zone,
  statut: row.statut,
  patientAffecte: row.p_id
    ? {
        _id: String(row.p_id),
        id: row.p_id,
        nom: row.p_nom,
        prenom: row.p_prenom,
        numeroDossier: row.numero_dossier,
        statut: row.d_statut || 'en_attente_triage',
        ...(includeClinical
          ? {
              age: row.p_age,
              sexe: row.p_sexe,
              dossierActif: row.d_id
                ? {
                    _id: String(row.d_id),
                    id: row.d_id,
                    priorite: row.priorite,
                    motifAdmission: row.motif_admission,
                    constantesVitales: row.constantes || {},
                  }
                : null,
            }
          : {
              dossierActif: null,
            }),
      }
    : null,
});

const getLits = async (req, res) => {
  try {
    const includeClinical = req.user?.role !== 'accueil';
    const { rows } = await db.query(`${fetchLitsQuery} ORDER BY l.code_box ASC`);
    const lits = rows.map((row) => formatLit(row, { includeClinical }));

    return res.json({
      success: true,
      count: lits.length,
      lits,
    });
  } catch (error) {
    console.error('Erreur getLits:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Erreur lors de la récupération des box.',
    });
  }
};

const updateLit = async (req, res) => {
  if (!req.user?.id) {
    return res.status(401).json({
      success: false,
      message: 'Utilisateur non authentifié.',
    });
  }

  const litId = normalizeId(req.params.id);
  if (!isValidId(litId)) {
    return res.status(400).json({
      success: false,
      message: 'Identifiant de box invalide.',
    });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const hasPatientId = Object.prototype.hasOwnProperty.call(body, 'patientId');
  const rawStatut = body.statut;

  let normalizedStatut = null;
  if (rawStatut !== undefined && rawStatut !== null && rawStatut !== '') {
    if (typeof rawStatut !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Statut de box invalide.',
      });
    }
    normalizedStatut = rawStatut.trim().toLowerCase();
    if (!ALLOWED_STATUTS.has(normalizedStatut)) {
      return res.status(400).json({
        success: false,
        message: 'Statut de box invalide.',
      });
    }
  }

  let cleanPatientId;
  if (hasPatientId) {
    if (body.patientId === null || body.patientId === '') {
      cleanPatientId = null;
    } else if (isValidId(body.patientId)) {
      cleanPatientId = normalizeId(body.patientId);
    } else {
      return res.status(400).json({
        success: false,
        message: 'Identifiant patient invalide.',
      });
    }
  }

  let client;
  let updatedLit;
  let newStatut;
  let freedLitIds = [];
  let patientChanged = false;

  try {
    client = await db.pool.connect();
    await client.query('BEGIN');

    const currentRes = await client.query(
      'SELECT id, statut, patient_affecte FROM lits WHERE id = $1 FOR UPDATE',
      [litId]
    );
    if (currentRes.rows.length === 0) {
      throw createHttpError(404, 'Box introuvable.');
    }

    const lit = currentRes.rows[0];
    newStatut = normalizedStatut || lit.statut;
    let newPatientId = lit.patient_affecte;

    if (hasPatientId) {
      if (cleanPatientId !== null) {
        const patRes = await client.query(
          'SELECT id FROM patients WHERE id = $1 FOR UPDATE',
          [cleanPatientId]
        );
        if (patRes.rows.length === 0) {
          throw createHttpError(404, 'Patient introuvable.');
        }

        // Détacher tout dossier actif (y compris un éventuel patient remplacé) pointant encore vers ce box
        await client.query(
          `UPDATE dossiers_urgence
           SET lit_id = NULL
           WHERE lit_id = $1 AND patient_id IS DISTINCT FROM $2 AND statut != 'sorti'`,
          [lit.id, cleanPatientId]
        );

        // Libérer l'ancien box éventuel de ce patient
        const freedRes = await client.query(
          `UPDATE lits
           SET patient_affecte = NULL, statut = 'libre', derniere_modification_par = $3
           WHERE patient_affecte = $1 AND id != $2
           RETURNING id`,
          [cleanPatientId, lit.id, req.user.id]
        );
        freedLitIds = freedRes.rows.map((r) => r.id);

        // Réassigner uniquement le dossier actif le plus récent du patient à ce box
        await client.query(
          `UPDATE dossiers_urgence
           SET lit_id = NULL
           WHERE patient_id = $1 AND statut != 'sorti' AND lit_id IS NOT NULL`,
          [cleanPatientId]
        );
        await client.query(
          `UPDATE dossiers_urgence
           SET lit_id = $1
           WHERE id = (
             SELECT id FROM dossiers_urgence
             WHERE patient_id = $2 AND statut != 'sorti'
             ORDER BY date_admission DESC
             LIMIT 1
           )`,
          [lit.id, cleanPatientId]
        );

        newPatientId = cleanPatientId;
        newStatut = 'occupe';
      } else {
        // Libération explicite du box
        await client.query(
          "UPDATE dossiers_urgence SET lit_id = NULL WHERE lit_id = $1 AND statut != 'sorti'",
          [lit.id]
        );
        newPatientId = null;
        if (!normalizedStatut) {
          newStatut = 'libre';
        }
      }
    } else if (newStatut !== 'occupe' && lit.patient_affecte) {
      // Passage en libre / nettoyage / maintenance : libère automatiquement le patient présent
      await client.query(
        "UPDATE dossiers_urgence SET lit_id = NULL WHERE lit_id = $1 AND statut != 'sorti'",
        [lit.id]
      );
      newPatientId = null;
    }

    await client.query(
      'UPDATE lits SET statut = $1, patient_affecte = $2, derniere_modification_par = $3 WHERE id = $4',
      [newStatut, newPatientId, req.user.id, lit.id]
    );

    const updatedRes = await client.query(`${fetchLitsQuery} WHERE l.id = $1`, [
      lit.id,
    ]);
    if (updatedRes.rows.length === 0) {
      throw createHttpError(404, 'Box introuvable après mise à jour.');
    }

    updatedLit = formatLit(updatedRes.rows[0], { includeClinical: true });
    patientChanged =
      String(lit.patient_affecte ?? '') !== String(newPatientId ?? '') ||
      freedLitIds.length > 0;

    await client.query('COMMIT');
  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        console.error('Erreur ROLLBACK updateLit:', rollbackErr.message);
      }
    }

    if (error.status) {
      return res.status(error.status).json({
        success: false,
        message: error.message,
      });
    }

    if (error.code === '22P02' || error.code === '22003') {
      return res.status(400).json({
        success: false,
        message: 'Identifiant patient ou box invalide.',
      });
    }

    if (error.code === '23503') {
      return res.status(409).json({
        success: false,
        message: 'Référence patient ou box invalide.',
      });
    }

    if (error.code === '23505') {
      return res.status(409).json({
        success: false,
        message: 'Ce patient est déjà affecté à un autre box.',
      });
    }

    if (error.code === '40P01' || error.code === '40001') {
      return res.status(409).json({
        success: false,
        message: 'Conflit de mise à jour simultané. Veuillez réessayer.',
      });
    }

    console.error('Erreur updateLit:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Erreur lors de la mise à jour du box.',
    });
  } finally {
    if (client) client.release();
  }

  // Émission temps réel uniquement après validation effective de la transaction
  emitEvent('lits:update', {
    action: 'modification',
    litId: updatedLit.id,
    statut: newStatut,
    freedLitIds,
  });
  emitEvent('stats:update', {});
  if (patientChanged) {
    emitEvent('patients:update', {
      action: 'affectation_lit',
      litId: updatedLit.id,
    });
  }

  return res.json({
    success: true,
    message: 'Statut du box mis à jour avec succès.',
    lit: updatedLit,
  });
};

module.exports = {
  getLits,
  updateLit,
};