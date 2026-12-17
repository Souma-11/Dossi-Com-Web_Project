const crypto = require('crypto');
const db = require('../config/db');
const { emitEvent } = require('../socket/socket');

const ALLOWED_PRIORITES = new Set(['P1', 'P2', 'P3', 'P4']);
const ALLOWED_STATUTS = new Set([
  'en_attente_triage',
  'en_attente_consultation',
  'en_consultation',
  'sorti',
]);
const ALLOWED_SEXES = new Set(['M', 'F', 'Autre']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_CONSTANTES_KEYS = 30;
const MAX_NESTED_KEYS = 10;
const MAX_CONSTANTES_BYTES = 4096;
const MAX_PRESCRIPTIONS_ITEMS = 100;
const MAX_PRESCRIPTION_LENGTH = 500;

const createHttpError = (status, message) => {
  const err = new Error(message);
  err.status = status;
  return err;
};

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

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

const formatName = (prenom, nom) =>
  [prenom, nom]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .join(' ');

const generateNumeroDossier = () =>
  `DOS-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

const parseAge = (raw) => {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 0 && raw <= 130 ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d{1,3}$/.test(trimmed)) return null;
    const num = Number(trimmed);
    return Number.isInteger(num) && num >= 0 && num <= 130 ? num : null;
  }
  return null;
};

const parseOptionalString = (value, maxLength, fieldLabel, { trim = true } = {}) => {
  if (value === null) return '';
  if (typeof value !== 'string') {
    throw createHttpError(400, `Le champ ${fieldLabel} doit être une chaîne de caractères.`);
  }
  const normalized = trim ? value.trim() : value;
  if (normalized.length > maxLength) {
    throw createHttpError(
      400,
      `Le champ ${fieldLabel} ne peut pas dépasser ${maxLength} caractères.`
    );
  }
  return normalized;
};

const sanitizeConstantes = (raw, depth = 0) => {
  if (!isPlainObject(raw)) {
    throw createHttpError(400, 'Les constantes vitales doivent être un objet valide.');
  }

  const keys = Object.keys(raw);
  const limit = depth === 0 ? MAX_CONSTANTES_KEYS : MAX_NESTED_KEYS;
  if (keys.length > limit) {
    throw createHttpError(400, 'Trop de champs dans les constantes vitales.');
  }

  const cleaned = Object.create(null);

  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key) || key.length === 0 || key.length > 64) {
      continue;
    }
    const val = raw[key];

    if (val === null || typeof val === 'boolean') {
      cleaned[key] = val;
    } else if (typeof val === 'number') {
      if (!Number.isFinite(val)) {
        throw createHttpError(400, `Valeur numérique invalide pour la constante '${key}'.`);
      }
      cleaned[key] = val;
    } else if (typeof val === 'string') {
      if (val.length > 100) {
        throw createHttpError(400, `La constante '${key}' est trop longue.`);
      }
      cleaned[key] = val.trim();
    } else if (depth === 0 && isPlainObject(val)) {
      cleaned[key] = sanitizeConstantes(val, depth + 1);
    } else {
      throw createHttpError(400, `Type invalide pour la constante '${key}'.`);
    }
  }

  if (depth === 0 && Buffer.byteLength(JSON.stringify(cleaned), 'utf8') > MAX_CONSTANTES_BYTES) {
    throw createHttpError(400, 'Les constantes vitales dépassent la taille autorisée.');
  }

  return cleaned;
};

const sanitizePrescriptions = (raw) => {
  if (raw === null || raw === '') {
    return JSON.stringify([]);
  }

  if (Array.isArray(raw)) {
    if (raw.length > MAX_PRESCRIPTIONS_ITEMS) {
      throw createHttpError(400, 'Trop de prescriptions dans ce dossier.');
    }
    const cleaned = [];
    for (const item of raw) {
      if (typeof item !== 'string') {
        throw createHttpError(400, 'Chaque prescription doit être une chaîne de caractères.');
      }
      const trimmed = item.trim();
      if (trimmed.length > MAX_PRESCRIPTION_LENGTH) {
        throw createHttpError(
          400,
          `Une prescription ne peut pas dépasser ${MAX_PRESCRIPTION_LENGTH} caractères.`
        );
      }
      if (trimmed) cleaned.push(trimmed);
    }
    return JSON.stringify(cleaned);
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length > 4000) {
      throw createHttpError(400, 'Le champ prescriptions est trop long.');
    }
    return JSON.stringify(trimmed ? [trimmed] : []);
  }

  throw createHttpError(400, 'Format de prescriptions invalide.');
};

const handlePgError = (res, error, label, fallbackMessage) => {
  if (error.status) {
    return res.status(error.status).json({
      success: false,
      message: error.message,
    });
  }

  if (error.code === '22P02' || error.code === '22003') {
    return res.status(400).json({
      success: false,
      message: 'Identifiant ou valeur invalide.',
    });
  }

  if (error.code === '22001' || error.code === '23514') {
    return res.status(400).json({
      success: false,
      message: 'Une valeur dépasse la taille autorisée ou est invalide.',
    });
  }

  if (error.code === '23503') {
    return res.status(409).json({
      success: false,
      message: 'Référence invalide en base de données.',
    });
  }

  if (error.code === '23505') {
    return res.status(409).json({
      success: false,
      message: 'Un enregistrement identique existe déjà.',
    });
  }

  if (error.code === '40P01' || error.code === '40001') {
    return res.status(409).json({
      success: false,
      message: 'Conflit de mise à jour simultané. Veuillez réessayer.',
    });
  }

  console.error(`Erreur ${label}:`, error.message);
  return res.status(500).json({
    success: false,
    message: fallbackMessage,
  });
};

const basePatientQuery = `
  SELECT
    p.id, p.numero_dossier, p.nom, p.prenom, p.date_naissance,
    EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_naissance))::int AS age,
    p.sexe, p.telephone, p.user_id, p.created_at,
    d.id AS d_id, d.lit_id, d.medecin_id, d.motif_admission,
    d.constantes, d.priorite, d.statut AS d_statut,
    d.diagnostic, d.prescriptions, d.date_admission, d.date_sortie,
    d.observations_triage, d.alerte_aggravation, d.triage_effectue_par,
    d.date_triage, d.compte_rendu, d.orientation_sortie, d.date_consultation,
    l.id AS l_id, l.code_box, l.zone AS l_zone, l.statut AS l_statut,
    med.nom AS med_nom, med.prenom AS med_prenom, med.role AS med_role,
    inf.nom AS inf_nom, inf.prenom AS inf_prenom, inf.role AS inf_role
  FROM patients p
  LEFT JOIN LATERAL (
    SELECT
      id, lit_id, medecin_id, motif_admission, constantes, priorite, statut,
      diagnostic, prescriptions, date_admission, date_sortie,
      observations_triage, alerte_aggravation, triage_effectue_par,
      date_triage, compte_rendu, orientation_sortie, date_consultation
    FROM dossiers_urgence
    WHERE patient_id = p.id
    ORDER BY date_admission DESC
    LIMIT 1
  ) d ON true
  LEFT JOIN lits l ON d.lit_id = l.id
  LEFT JOIN users med ON d.medecin_id = med.id
  LEFT JOIN users inf ON d.triage_effectue_par = inf.id
`;

const parsePrescriptions = (raw) => {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item)).filter(Boolean);
  }
  if (typeof raw !== 'string') return [];

  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item)).filter(Boolean);
    }
    return parsed ? [String(parsed)] : [];
  } catch {
    return raw.split('\n').filter(Boolean);
  }
};

const formatPatient = (row, { includeClinical = true } = {}) => ({
  _id: String(row.id),
  id: row.id,
  numeroDossier: row.numero_dossier,
  nom: row.nom,
  prenom: row.prenom,
  age: row.age ?? 0,
  sexe: row.sexe,
  telephone: row.telephone || '',
  statut: row.d_statut || 'en_attente_triage',
  dateArrivee: row.date_admission || row.created_at,
  dateSortie: row.date_sortie || null,
  userAccount:
    row.user_id !== null && row.user_id !== undefined ? String(row.user_id) : null,
  dossierActif:
    includeClinical && row.d_id
      ? {
          _id: String(row.d_id),
          id: row.d_id,
          motifAdmission: row.motif_admission,
          constantesVitales: isPlainObject(row.constantes) ? row.constantes : {},
          priorite: row.priorite || null,
          observationsTriage: row.observations_triage || '',
          alerteAggravation: isPlainObject(row.alerte_aggravation)
            ? row.alerte_aggravation
            : { active: false },
          dateTriage: row.date_triage || null,
          diagnostic: row.diagnostic || '',
          prescriptions: parsePrescriptions(row.prescriptions),
          compteRendu: row.compte_rendu || '',
          orientationSortie: row.orientation_sortie || 'en_cours',
          dateConsultation: row.date_consultation || null,
          dateCloture: row.date_sortie || null,
          medecinResponsable: row.medecin_id
            ? {
                _id: String(row.medecin_id),
                id: row.medecin_id,
                name: formatName(row.med_prenom, row.med_nom),
                role: row.med_role || 'medecin',
              }
            : null,
          triageEffectuePar: row.triage_effectue_par
            ? {
                _id: String(row.triage_effectue_par),
                id: row.triage_effectue_par,
                name: formatName(row.inf_prenom, row.inf_nom),
                role: row.inf_role || 'infirmier',
              }
            : null,
        }
      : null,
  litActuel: row.l_id
    ? {
        _id: String(row.l_id),
        id: row.l_id,
        numeroBox: row.code_box,
        service: row.l_zone,
        statut: row.l_statut,
      }
    : null,
});

const isOwnerPatient = (rowUserId, reqUserId) =>
  rowUserId !== null &&
  rowUserId !== undefined &&
  reqUserId !== null &&
  reqUserId !== undefined &&
  String(rowUserId) === String(reqUserId);

const calculerPosition = async (patientId) => {
  const { rows } = await db.query(`
    SELECT patient_id
    FROM dossiers_urgence
    WHERE statut IN ('en_attente_consultation', 'en_consultation')
    ORDER BY
      CASE priorite
        WHEN 'P1' THEN 1
        WHEN 'P2' THEN 2
        WHEN 'P3' THEN 3
        WHEN 'P4' THEN 4
        ELSE 9
      END ASC,
      date_triage ASC NULLS LAST
  `);

  const index = rows.findIndex((r) => String(r.patient_id) === String(patientId));
  return { filePosition: index === -1 ? null : index + 1, fileTotal: rows.length };
};

const safeRollback = async (client, label) => {
  if (!client) return;
  try {
    await client.query('ROLLBACK');
  } catch (rollbackErr) {
    console.error(`Erreur ROLLBACK ${label}:`, rollbackErr.message);
  }
};

const createPatient = async (req, res) => {
  const body = isPlainObject(req.body) ? req.body : {};

  let cleanNom;
  let cleanPrenom;
  let cleanAge;
  let cleanSexe;
  let cleanTelephone;
  let cleanMotif;

  try {
    if (
      typeof body.nom !== 'string' ||
      typeof body.prenom !== 'string' ||
      typeof body.sexe !== 'string' ||
      typeof body.motifAdmission !== 'string'
    ) {
      throw createHttpError(
        400,
        "Nom, prénom, âge, sexe et motif d'admission sont obligatoires."
      );
    }

    cleanNom = body.nom.trim();
    cleanPrenom = body.prenom.trim();
    cleanAge = parseAge(body.age);
    cleanSexe = body.sexe.trim();
    cleanMotif = body.motifAdmission.trim();
    cleanTelephone =
      body.telephone === undefined
        ? ''
        : parseOptionalString(body.telephone, 30, 'téléphone');

    if (!cleanNom || !cleanPrenom || cleanAge === null || !cleanSexe || !cleanMotif) {
      throw createHttpError(
        400,
        "Nom, prénom, âge (0 à 130), sexe et motif d'admission valides sont obligatoires."
      );
    }

    if (cleanNom.length > 100 || cleanPrenom.length > 100) {
      throw createHttpError(400, 'Le nom et le prénom ne peuvent pas dépasser 100 caractères.');
    }

    if (!ALLOWED_SEXES.has(cleanSexe)) {
      throw createHttpError(
        400,
        "Valeur de sexe invalide ('M', 'F' ou 'Autre' attendu)."
      );
    }

    if (cleanMotif.length > 1000) {
      throw createHttpError(
        400,
        "Le motif d'admission ne peut pas dépasser 1000 caractères."
      );
    }
  } catch (error) {
    return handlePgError(
      res,
      error,
      'createPatient',
      "Erreur lors de l'enregistrement du patient."
    );
  }

  let client;
  let populatedPatient;
  let patientId;

  try {
    client = await db.pool.connect();

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const numeroDossier = generateNumeroDossier();

      try {
        await client.query('BEGIN');

        const patRes = await client.query(
          `INSERT INTO patients (numero_dossier, nom, prenom, date_naissance, sexe, telephone)
           VALUES ($1, $2, $3, (CURRENT_DATE - ($4::int * INTERVAL '1 year'))::date, $5, $6)
           RETURNING id`,
          [numeroDossier, cleanNom, cleanPrenom, cleanAge, cleanSexe, cleanTelephone]
        );
        patientId = patRes.rows[0].id;

        await client.query(
          `INSERT INTO dossiers_urgence (patient_id, motif_admission, statut)
           VALUES ($1, $2, 'en_attente_triage')`,
          [patientId, cleanMotif]
        );

        const fullRes = await client.query(`${basePatientQuery} WHERE p.id = $1`, [
          patientId,
        ]);
        populatedPatient = formatPatient(fullRes.rows[0], {
          includeClinical: req.user?.role !== 'accueil',
        });

        await client.query('COMMIT');
        break;
      } catch (err) {
        await safeRollback(client, 'createPatient');
        const isDossierCollision =
          err.code === '23505' &&
          String(err.constraint || '').toLowerCase().includes('numero_dossier');

        if (isDossierCollision && attempt < 2) {
          continue;
        }
        throw err;
      }
    }
  } catch (error) {
    return handlePgError(
      res,
      error,
      'createPatient',
      "Erreur lors de l'enregistrement du patient."
    );
  } finally {
    if (client) client.release();
  }

  emitEvent('patients:update', { action: 'admission', patientId });
  emitEvent('stats:update', {});

  return res.status(201).json({
    success: true,
    message: 'Patient enregistré avec succès aux urgences.',
    patient: populatedPatient,
  });
};

const getPatients = async (req, res) => {
  try {
    let whereClause = '';
    let params = [];
    const role = req.user?.role;
    const includeClinical = role !== 'accueil';

    if (role === 'patient') {
      whereClause = 'WHERE p.user_id = $1';
      params = [req.user.id];
    } else if (req.query.statut !== undefined && req.query.statut !== '') {
      if (typeof req.query.statut !== 'string') {
        return res.status(400).json({
          success: false,
          message: 'Paramètre de statut invalide.',
        });
      }
      const cleanStatut = req.query.statut.trim().toLowerCase();
      if (!ALLOWED_STATUTS.has(cleanStatut)) {
        return res.status(400).json({
          success: false,
          message: 'Statut de filtrage invalide.',
        });
      }
      whereClause = "WHERE COALESCE(d.statut, 'en_attente_triage') = $1";
      params = [cleanStatut];
    }

    const { rows } = await db.query(
      `${basePatientQuery} ${whereClause} ORDER BY COALESCE(d.date_admission, p.created_at) DESC`,
      params
    );
    const patients = rows.map((row) => formatPatient(row, { includeClinical }));

    let filePosition = null;
    let fileTotal = null;
    if (role === 'patient' && patients.length > 0) {
      const actif = patients.find((p) => p.statut !== 'sorti') || patients[0];
      const position = await calculerPosition(actif.id);
      filePosition = position.filePosition;
      fileTotal = position.fileTotal;
    }

    return res.json({
      success: true,
      count: patients.length,
      filePosition,
      fileTotal,
      patients,
    });
  } catch (error) {
    return handlePgError(
      res,
      error,
      'getPatients',
      'Erreur lors de la récupération des patients.'
    );
  }
};

const getPatientById = async (req, res) => {
  try {
    const patientId = normalizeId(req.params.id);
    if (!isValidId(patientId)) {
      return res.status(400).json({
        success: false,
        message: 'Identifiant patient invalide.',
      });
    }

    const { rows } = await db.query(`${basePatientQuery} WHERE p.id = $1`, [patientId]);
    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Patient non trouvé.',
      });
    }

    const row = rows[0];
    if (req.user?.role === 'patient' && !isOwnerPatient(row.user_id, req.user.id)) {
      return res.status(403).json({
        success: false,
        message: 'Accès non autorisé à ce dossier médical.',
      });
    }

    const patient = formatPatient(row, {
      includeClinical: req.user?.role !== 'accueil',
    });

    return res.json({ success: true, patient });
  } catch (error) {
    return handlePgError(res, error, 'getPatientById', 'Erreur serveur.');
  }
};

const triagePatient = async (req, res) => {
  if (!req.user?.id) {
    return res.status(401).json({
      success: false,
      message: 'Utilisateur non authentifié.',
    });
  }

  const patientId = normalizeId(req.params.id);
  if (!isValidId(patientId)) {
    return res.status(400).json({
      success: false,
      message: 'Identifiant patient invalide.',
    });
  }

  const body = isPlainObject(req.body) ? req.body : {};
  let cleanPriorite;
  let cleanConstantes = null;
  let hasObs = false;
  let cleanObs = '';

  try {
    if (typeof body.priorite !== 'string') {
      throw createHttpError(400, 'Une priorité valide (P1, P2, P3 ou P4) est requise.');
    }
    cleanPriorite = body.priorite.trim().toUpperCase();
    if (!ALLOWED_PRIORITES.has(cleanPriorite)) {
      throw createHttpError(400, 'Une priorité valide (P1, P2, P3 ou P4) est requise.');
    }

    if (body.constantesVitales !== undefined) {
      cleanConstantes = sanitizeConstantes(body.constantesVitales);
    }

    if (body.observationsTriage !== undefined) {
      hasObs = true;
      cleanObs = parseOptionalString(body.observationsTriage, 2000, 'observations de triage');
    }
  } catch (error) {
    return handlePgError(res, error, 'triagePatient', 'Erreur lors du triage du patient.');
  }

  let client;
  let updatedPatient;
  let lockedPatientId;

  try {
    client = await db.pool.connect();
    await client.query('BEGIN');

    const patRes = await client.query(
      'SELECT id FROM patients WHERE id = $1 FOR UPDATE',
      [patientId]
    );
    if (patRes.rows.length === 0) {
      throw createHttpError(404, 'Patient introuvable.');
    }
    lockedPatientId = patRes.rows[0].id;

    const dossierRes = await client.query(
      `SELECT id, statut, constantes, observations_triage
       FROM dossiers_urgence
       WHERE patient_id = $1
       ORDER BY date_admission DESC
       LIMIT 1
       FOR UPDATE`,
      [lockedPatientId]
    );
    const dossier = dossierRes.rows[0] || null;

    if (dossier && dossier.statut === 'sorti') {
      throw createHttpError(409, 'Impossible de trier un dossier déjà clôturé.');
    }

    const baseConstantes = isPlainObject(dossier?.constantes) ? dossier.constantes : {};
    const mergedConstantes = cleanConstantes
      ? { ...baseConstantes, ...cleanConstantes }
      : { ...baseConstantes };

    if (
      Buffer.byteLength(JSON.stringify(mergedConstantes), 'utf8') > MAX_CONSTANTES_BYTES
    ) {
      throw createHttpError(400, 'Les constantes vitales dépassent la taille autorisée.');
    }

    const obs = hasObs ? cleanObs : dossier?.observations_triage || '';

    if (!dossier) {
      await client.query(
        `INSERT INTO dossiers_urgence
          (patient_id, motif_admission, constantes, priorite, observations_triage, triage_effectue_par, date_triage, statut)
         VALUES ($1, 'Non renseigné', $2::jsonb, $3, $4, $5, NOW(), 'en_attente_consultation')`,
        [lockedPatientId, JSON.stringify(mergedConstantes), cleanPriorite, obs, req.user.id]
      );
    } else {
      await client.query(
        `UPDATE dossiers_urgence
         SET constantes = $1::jsonb,
             priorite = $2,
             observations_triage = $3,
             triage_effectue_par = $4,
             date_triage = NOW(),
             statut = CASE WHEN statut = 'en_consultation' THEN statut ELSE 'en_attente_consultation' END
         WHERE id = $5`,
        [JSON.stringify(mergedConstantes), cleanPriorite, obs, req.user.id, dossier.id]
      );
    }

    const updatedRes = await client.query(`${basePatientQuery} WHERE p.id = $1`, [
      lockedPatientId,
    ]);
    updatedPatient = formatPatient(updatedRes.rows[0], { includeClinical: true });

    await client.query('COMMIT');
  } catch (error) {
    await safeRollback(client, 'triagePatient');
    return handlePgError(res, error, 'triagePatient', 'Erreur lors du triage du patient.');
  } finally {
    if (client) client.release();
  }

  emitEvent('patients:update', {
    action: 'triage',
    patientId: lockedPatientId,
    priorite: cleanPriorite,
  });
  emitEvent('stats:update', {});

  return res.json({
    success: true,
    message: `Tri validé avec priorité ${cleanPriorite}. Patient orienté vers la file d'attente médicale.`,
    patient: updatedPatient,
  });
};

const consultationPatient = async (req, res) => {
  if (!req.user?.id) {
    return res.status(401).json({
      success: false,
      message: 'Utilisateur non authentifié.',
    });
  }

  const patientId = normalizeId(req.params.id);
  if (!isValidId(patientId)) {
    return res.status(400).json({
      success: false,
      message: 'Identifiant patient invalide.',
    });
  }

  const body = isPlainObject(req.body) ? req.body : {};
  let hasDiagnostic = false;
  let cleanDiagnostic = '';
  let hasPrescriptions = false;
  let cleanPrescriptions = null;
  let hasCompteRendu = false;
  let cleanCompteRendu = '';
  let cleanOrientation = null;
  let explicitCloture = false;

  try {
    if (body.diagnostic !== undefined) {
      hasDiagnostic = true;
      cleanDiagnostic = parseOptionalString(body.diagnostic, 4000, 'diagnostic');
    }

    if (body.prescriptions !== undefined) {
      hasPrescriptions = true;
      cleanPrescriptions = sanitizePrescriptions(body.prescriptions);
    }

    if (body.compteRendu !== undefined) {
      hasCompteRendu = true;
      cleanCompteRendu = parseOptionalString(body.compteRendu, 4000, 'compte rendu');
    }

    if (
      body.orientationSortie !== undefined &&
      body.orientationSortie !== null &&
      body.orientationSortie !== ''
    ) {
      if (typeof body.orientationSortie !== 'string') {
        throw createHttpError(400, 'Orientation de sortie invalide.');
      }
      cleanOrientation = body.orientationSortie.trim();
      if (cleanOrientation.length > 60) {
        throw createHttpError(400, 'Orientation de sortie invalide.');
      }
    }

    if (
      body.terminerConsultation !== undefined &&
      typeof body.terminerConsultation !== 'boolean'
    ) {
      throw createHttpError(400, 'Le champ terminerConsultation doit être un booléen.');
    }
    explicitCloture = body.terminerConsultation === true;
  } catch (error) {
    return handlePgError(
      res,
      error,
      'consultationPatient',
      'Erreur lors de la consultation médicale.'
    );
  }

  let client;
  let updatedPatient;
  let lockedPatientId;
  let isSorti = false;
  let freedLitIds = [];

  try {
    client = await db.pool.connect();
    await client.query('BEGIN');

    const patRes = await client.query(
      'SELECT id FROM patients WHERE id = $1 FOR UPDATE',
      [patientId]
    );
    if (patRes.rows.length === 0) {
      throw createHttpError(404, 'Patient introuvable.');
    }
    lockedPatientId = patRes.rows[0].id;

    const dossierRes = await client.query(
      `SELECT id, statut, lit_id, diagnostic, prescriptions, compte_rendu, orientation_sortie
       FROM dossiers_urgence
       WHERE patient_id = $1
       ORDER BY date_admission DESC
       LIMIT 1
       FOR UPDATE`,
      [lockedPatientId]
    );
    const dossier = dossierRes.rows[0] || null;

    if (!dossier) {
      throw createHttpError(400, 'Aucun dossier actif pour ce patient.');
    }

    if (dossier.statut === 'sorti') {
      throw createHttpError(409, 'Ce dossier est déjà clôturé.');
    }

    const diagVal = hasDiagnostic ? cleanDiagnostic : dossier.diagnostic || '';
    const prescVal = hasPrescriptions ? cleanPrescriptions : dossier.prescriptions;
    const crVal = hasCompteRendu ? cleanCompteRendu : dossier.compte_rendu || '';
    const orientVal = cleanOrientation || dossier.orientation_sortie || 'en_cours';

    isSorti =
      explicitCloture ||
      orientVal === 'retour_domicile' ||
      orientVal === 'hospitalisation';
    const newStatut = isSorti ? 'sorti' : 'en_consultation';

    await client.query(
      `UPDATE dossiers_urgence
       SET diagnostic = $1,
           prescriptions = $2,
           compte_rendu = $3,
           orientation_sortie = $4,
           medecin_id = $5,
           date_consultation = COALESCE(date_consultation, NOW()),
           statut = $6,
           date_sortie = CASE WHEN $6 = 'sorti' THEN NOW() ELSE date_sortie END,
           lit_id = CASE WHEN $6 = 'sorti' THEN NULL ELSE lit_id END
       WHERE id = $7`,
      [diagVal, prescVal, crVal, orientVal, req.user.id, newStatut, dossier.id]
    );

    if (isSorti) {
      const freedRes =
        dossier.lit_id !== null && dossier.lit_id !== undefined
          ? await client.query(
              `UPDATE lits
               SET statut = 'nettoyage', patient_affecte = NULL, derniere_modification_par = $1
               WHERE patient_affecte = $2 OR (id = $3 AND patient_affecte IS NULL)
               RETURNING id`,
              [req.user.id, lockedPatientId, dossier.lit_id]
            )
          : await client.query(
              `UPDATE lits
               SET statut = 'nettoyage', patient_affecte = NULL, derniere_modification_par = $1
               WHERE patient_affecte = $2
               RETURNING id`,
              [req.user.id, lockedPatientId]
            );
      freedLitIds = freedRes.rows.map((r) => r.id);
    }

    const updatedRes = await client.query(`${basePatientQuery} WHERE p.id = $1`, [
      lockedPatientId,
    ]);
    updatedPatient = formatPatient(updatedRes.rows[0], { includeClinical: true });

    await client.query('COMMIT');
  } catch (error) {
    await safeRollback(client, 'consultationPatient');
    return handlePgError(
      res,
      error,
      'consultationPatient',
      'Erreur lors de la consultation médicale.'
    );
  } finally {
    if (client) client.release();
  }

  if (freedLitIds.length > 0) {
    emitEvent('lits:update', {
      action: 'liberation',
      patientId: lockedPatientId,
      freedLitIds,
    });
  }
  emitEvent('patients:update', {
    action: isSorti ? 'cloture' : 'consultation',
    patientId: lockedPatientId,
  });
  emitEvent('stats:update', {});

  return res.json({
    success: true,
    message: 'Consultation médicale enregistrée avec succès.',
    patient: updatedPatient,
  });
};

const signalerAggravation = async (req, res) => {
  if (!req.user?.id) {
    return res.status(401).json({
      success: false,
      message: 'Utilisateur non authentifié.',
    });
  }

  const patientId = normalizeId(req.params.id);
  if (!isValidId(patientId)) {
    return res.status(400).json({
      success: false,
      message: 'Identifiant patient invalide.',
    });
  }

  let client;
  let lockedPatientId;

  try {
    client = await db.pool.connect();
    await client.query('BEGIN');

    const patRes = await client.query(
      'SELECT id, user_id FROM patients WHERE id = $1 FOR UPDATE',
      [patientId]
    );
    if (patRes.rows.length === 0) {
      throw createHttpError(404, 'Patient introuvable.');
    }

    const patientRow = patRes.rows[0];
    if (
      req.user.role === 'patient' &&
      !isOwnerPatient(patientRow.user_id, req.user.id)
    ) {
      throw createHttpError(403, 'Accès non autorisé à ce dossier médical.');
    }
    lockedPatientId = patientRow.id;

    const dossierRes = await client.query(
      `SELECT id, statut, alerte_aggravation
       FROM dossiers_urgence
       WHERE patient_id = $1
       ORDER BY date_admission DESC
       LIMIT 1
       FOR UPDATE`,
      [lockedPatientId]
    );
    const dossier = dossierRes.rows[0] || null;

    if (!dossier || dossier.statut === 'sorti') {
      throw createHttpError(400, 'Ce dossier est clôturé ou introuvable.');
    }

    if (isPlainObject(dossier.alerte_aggravation) && dossier.alerte_aggravation.active) {
      throw createHttpError(
        409,
        "Une alerte d'aggravation est déjà en cours pour ce patient."
      );
    }

    const alerte = {
      active: true,
      dateSignalement: new Date().toISOString(),
      dateTraitement: null,
      traiteePar: null,
    };

    await client.query(
      'UPDATE dossiers_urgence SET alerte_aggravation = $1::jsonb WHERE id = $2',
      [JSON.stringify(alerte), dossier.id]
    );

    await client.query('COMMIT');
  } catch (error) {
    await safeRollback(client, 'signalerAggravation');
    return handlePgError(
      res,
      error,
      'signalerAggravation',
      'Erreur lors du signalement.'
    );
  } finally {
    if (client) client.release();
  }

  emitEvent('alerts:update', { action: 'signalement', patientId: lockedPatientId });
  emitEvent('patients:update', { action: 'aggravation', patientId: lockedPatientId });

  return res.json({
    success: true,
    message:
      "Alerte transmise à l'équipe soignante. Un professionnel va vous prendre en charge. En cas d'urgence vitale, appelez immédiatement un soignant.",
  });
};

const traiterAggravation = async (req, res) => {
  if (!req.user?.id) {
    return res.status(401).json({
      success: false,
      message: 'Utilisateur non authentifié.',
    });
  }

  const patientId = normalizeId(req.params.id);
  if (!isValidId(patientId)) {
    return res.status(400).json({
      success: false,
      message: 'Identifiant patient invalide.',
    });
  }

  let client;
  let lockedPatientId;
  let patientLabel;

  try {
    client = await db.pool.connect();
    await client.query('BEGIN');

    const patRes = await client.query(
      'SELECT id, nom, prenom FROM patients WHERE id = $1 FOR UPDATE',
      [patientId]
    );
    if (patRes.rows.length === 0) {
      throw createHttpError(404, 'Patient introuvable.');
    }

    lockedPatientId = patRes.rows[0].id;
    patientLabel = formatName(patRes.rows[0].prenom, patRes.rows[0].nom);

    const dossierRes = await client.query(
      `SELECT id, alerte_aggravation
       FROM dossiers_urgence
       WHERE patient_id = $1
       ORDER BY date_admission DESC
       LIMIT 1
       FOR UPDATE`,
      [lockedPatientId]
    );
    const dossier = dossierRes.rows[0] || null;

    if (
      !dossier ||
      !isPlainObject(dossier.alerte_aggravation) ||
      !dossier.alerte_aggravation.active
    ) {
      throw createHttpError(400, 'Aucune alerte active pour ce patient.');
    }

    const alerte = {
      ...dossier.alerte_aggravation,
      active: false,
      dateTraitement: new Date().toISOString(),
      traiteePar: req.user.id,
    };

    await client.query(
      'UPDATE dossiers_urgence SET alerte_aggravation = $1::jsonb WHERE id = $2',
      [JSON.stringify(alerte), dossier.id]
    );

    await client.query('COMMIT');
  } catch (error) {
    await safeRollback(client, 'traiterAggravation');
    return handlePgError(
      res,
      error,
      'traiterAggravation',
      "Erreur lors du traitement de l'alerte."
    );
  } finally {
    if (client) client.release();
  }

  emitEvent('alerts:update', { action: 'traitement', patientId: lockedPatientId });
  emitEvent('patients:update', {
    action: 'aggravation_traitee',
    patientId: lockedPatientId,
  });

  return res.json({
    success: true,
    message: `Alerte d'aggravation de ${patientLabel} traitée.`,
  });
};

module.exports = {
  createPatient,
  getPatients,
  getPatientById,
  triagePatient,
  consultationPatient,
  signalerAggravation,
  traiterAggravation,
};