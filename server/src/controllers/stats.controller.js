const db = require('../config/db');

let inFlightStats = null;

const computePublicStats = async () => {
  const [litsRes, dossiersRes] = await Promise.all([
    db.query(`
      SELECT
        COUNT(*)::int AS box_total,
        COUNT(*) FILTER (WHERE statut = 'occupe')::int AS box_occupes,
        COUNT(*) FILTER (WHERE statut = 'libre')::int AS box_libres,
        COUNT(*) FILTER (WHERE statut = 'nettoyage')::int AS box_nettoyage,
        COUNT(*) FILTER (WHERE statut = 'maintenance')::int AS box_maintenance
      FROM lits
    `),
    db.query(`
      SELECT
        COUNT(*) FILTER (
          WHERE statut IN ('en_attente_triage', 'en_attente_consultation')
        )::int AS patients_en_attente,
        COUNT(*) FILTER (
          WHERE statut = 'en_consultation'
        )::int AS patients_en_consultation,
        COALESCE(
          ROUND(
            (AVG(
              GREATEST(
                0,
                EXTRACT(EPOCH FROM (NOW() - COALESCE(date_triage, date_admission))) / 60.0
              )
            ) FILTER (
              WHERE statut = 'en_attente_consultation'
                AND COALESCE(date_triage, date_admission) IS NOT NULL
            ))::numeric
          )::int,
          0
        ) AS attente_moyenne
      FROM dossiers_urgence
      WHERE statut IN ('en_attente_triage', 'en_attente_consultation', 'en_consultation')
    `),
  ]);

  const litRow = litsRes.rows[0] || {};
  const dossierRow = dossiersRes.rows[0] || {};

  const boxTotal = Number(litRow.box_total) || 0;
  const boxOccupes = Number(litRow.box_occupes) || 0;
  const boxLibres = Number(litRow.box_libres) || 0;
  const boxNettoyage = Number(litRow.box_nettoyage) || 0;
  const boxMaintenance = Number(litRow.box_maintenance) || 0;

  const utilisables = boxTotal - boxMaintenance;
  const saturation =
    utilisables > 0
      ? Math.min(100, Math.max(0, Math.round((boxOccupes / utilisables) * 100)))
      : 0;

  return {
    saturation,
    patientsEnAttente: Number(dossierRow.patients_en_attente) || 0,
    patientsEnConsultation: Number(dossierRow.patients_en_consultation) || 0,
    boxTotal,
    boxLibres,
    boxOccupes,
    boxNettoyage,
    boxMaintenance,
    attenteMoyenne: Number(dossierRow.attente_moyenne) || 0,
    updatedAt: new Date().toISOString(),
  };
};

const getStatsPublic = async (req, res) => {
  try {
    // Mutualise une requête déjà en vol lors d'une rafale (sans cache périmé)
    if (!inFlightStats) {
      inFlightStats = computePublicStats().finally(() => {
        inFlightStats = null;
      });
    }

    const stats = await inFlightStats;
    res.set('Cache-Control', 'no-store');

    return res.json({
      success: true,
      stats,
    });
  } catch (error) {
    console.error('Erreur getStatsPublic:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Erreur lors du calcul des indicateurs.',
    });
  }
};

module.exports = { getStatsPublic };