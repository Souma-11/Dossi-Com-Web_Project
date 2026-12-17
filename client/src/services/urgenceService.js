import { apiRequest, getLocalDB, saveLocalDB } from './api';

function formatHeure(isoDate) {
  if (!isoDate) return '—';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function calcAttenteMin(isoDate) {
  if (!isoDate) return 0;
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return 0;
  return Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
}

function mapStatutAccueil(statutSql) {
  if (statutSql === 'en_consultation') return 'En consultation';
  if (statutSql === 'en_attente_triage' || statutSql === 'en_attente_consultation') {
    return 'En attente';
  }
  if (statutSql === 'sorti') return 'Sorti';
  return 'Nouveau';
}

function mapEtapePatient(statutSql) {
  if (statutSql === 'en_attente_triage') return 1;
  if (statutSql === 'en_attente_consultation') return 2;
  if (statutSql === 'en_consultation') return 3;
  if (statutSql === 'sorti') return 4;
  return 0;
}

function normalizeText(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function patientMatchesUser(patient, user) {
  if (!patient || !user) return false;

  const userIds = [user.id, user._id, user.patientId].filter(Boolean).map(String);
  const itemIds = [patient.userId, patient.utilisateurId, patient.patientId]
    .filter(Boolean)
    .map(String);

  if (userIds.length > 0 && itemIds.length > 0) {
    return itemIds.some((id) => userIds.includes(id));
  }

  const userEmail = normalizeText(user.email || user.identifiant);
  const itemEmail = normalizeText(patient.email || patient.patientEmail);
  if (userEmail && itemEmail) {
    return userEmail === itemEmail;
  }

  const patientFullA = normalizeText(`${patient.prenom || ''} ${patient.nom || ''}`);
  const patientFullB = normalizeText(`${patient.nom || ''} ${patient.prenom || ''}`);
  const userFull = normalizeText(
    `${user.prenom || ''} ${user.nom || ''}`.trim() || user.name
  );

  if (userFull && (patientFullA || patientFullB)) {
    return userFull === patientFullA || userFull === patientFullB;
  }

  return false;
}

function reclamationMatchesUser(rec, user) {
  if (!rec || !user) return false;

  const userIds = [user.id, user._id, user.patientId].filter(Boolean).map(String);
  const recIds = [rec.userId, rec.patientId, rec.auteurId].filter(Boolean).map(String);

  if (userIds.length > 0 && recIds.length > 0) {
    if (recIds.some((id) => userIds.includes(id))) {
      return true;
    }
  }

  const userEmail = normalizeText(user.email || user.identifiant);
  const recEmail = normalizeText(rec.patientEmail || rec.email || rec.auteurEmail);

  if (userEmail && recEmail) {
    return userEmail === recEmail;
  }

  return false;
}

export const urgenceService = {
  // Appelle désormais l'endpoint public réel (à confirmer avec statsController côté serveur)
  async getPublicStats() {
    const res = await apiRequest('/stats/public');
    const stats = res?.stats || res?.data || res || {};

    return {
      saturation: stats.saturation ?? stats.tauxSaturation ?? 0,
      medecinsPresents: stats.medecinsPresents ?? 0,
      patientsAttente: stats.patientsAttente ?? stats.patientsEnAttente ?? 0,
      attenteMoyenne: stats.attenteMoyenne ?? stats.tempsAttenteMoyen ?? 0,
    };
  },

  async getFileAttenteData() {
    const res = await apiRequest('/patients');
    const patients = (res.patients || []).map((p) => {
      const min = calcAttenteMin(p.dateArrivee);
      const enAttente =
        p.statut === 'en_attente_triage' || p.statut === 'en_attente_consultation';
      return {
        id: p.id,
        dossier: p.numeroDossier,
        nom: p.nom,
        prenom: p.prenom,
        age: p.age ?? 0,
        priorite: p.dossierActif?.priorite || null,
        statut: p.statut,
        statutSql: p.statut,
        arrivee: formatHeure(p.dateArrivee),
        attente: enAttente ? `${min} min` : '—',
      };
    });

    return { patients };
  },

  async getAccueilData() {
    const res = await apiRequest('/patients');
    const patients = (res.patients || []).map((p) => {
      const statut = mapStatutAccueil(p.statut);
      const min = calcAttenteMin(p.dateArrivee);
      return {
        id: p.id,
        dossier: p.numeroDossier,
        nom: p.nom,
        prenom: p.prenom,
        age: p.age ?? 0,
        sexe: p.sexe || 'M',
        telephone: p.telephone || '',
        motifAdmission: p.dossierActif?.motifAdmission || '',
        // Priorité volontairement absente de la vue administrative Accueil (secret médical)
        statut,
        statutSql: p.statut,
        arrivee: formatHeure(p.dateArrivee),
        attente: statut === 'En attente' ? `${min} min` : '—',
      };
    });

    return { patients };
  },

  async creerPatient({ nom, prenom, age, dateNaissance, sexe, telephone, motifAdmission }) {
    let computedAge = Number(age);
    if (Number.isNaN(computedAge) || computedAge <= 0) {
      const birthYear = dateNaissance
        ? new Date(dateNaissance).getFullYear()
        : 1990;
      computedAge = Math.max(0, new Date().getFullYear() - birthYear);
    }

    const res = await apiRequest('/patients', {
      method: 'POST',
      body: JSON.stringify({
        nom: nom.trim(),
        prenom: prenom.trim(),
        age: computedAge,
        sexe: sexe || 'M',
        telephone: telephone?.trim() || '',
        motifAdmission: motifAdmission?.trim() || 'Admission enregistrée à l’accueil',
      }),
    });

    window.dispatchEvent(new Event('dossicom:db-updated'));
    return res.patient;
  },

  async ouvrirPassage(patientId) {
    const res = await apiRequest(`/patients/${patientId}`);
    const p = res.patient;
    window.dispatchEvent(new Event('dossicom:db-updated'));
    return {
      dossier: p.numeroDossier,
      heure: formatHeure(p.dateArrivee),
    };
  },

  async getInfirmierData() {
    const res = await apiRequest('/patients');
    const list = res.patients || [];

    const aTrier = list
      .filter((p) => p.statut === 'en_attente_triage')
      .map((p) => ({
        id: p.id,
        dossier: p.numeroDossier,
        patient: `${p.nom.toUpperCase()} ${p.prenom}`,
        arrivee: formatHeure(p.dateArrivee),
        attenteMin: calcAttenteMin(p.dateArrivee),
        motifInitial: p.dossierActif?.motifAdmission || 'Admission urgences',
      }));

    const alertes = list
      .filter((p) => p.dossierActif?.alerteAggravation?.active)
      .map((p) => ({
        id: p.id,
        patientId: p.id,
        type: 'Aggravation',
        origine: 'Signalée par le patient',
        dossier: p.numeroDossier,
        patient: `${p.nom.toUpperCase()} ${p.prenom}`,
        ilYa: p.dossierActif?.alerteAggravation?.dateSignalement
          ? `${calcAttenteMin(p.dossierActif.alerteAggravation.dateSignalement)} min`
          : 'À l’instant',
        prioriteActuelle: p.dossierActif?.priorite || 'P3',
      }));

    const historique = {};
    list.forEach((p) => {
      if (p.dossierActif?.priorite) {
        historique[p.numeroDossier] = [
          {
            heure: formatHeure(p.dossierActif.dateTriage || p.dateArrivee),
            niveau: p.dossierActif.priorite,
            motif: p.dossierActif.observationsTriage || p.dossierActif.motifAdmission,
            auteur: p.dossierActif.triageEffectuePar?.name || 'Infirmier IAO',
          },
        ];
      }
    });

    const patientsEnAttente = list.filter((p) => p.statut !== 'sorti').length;

    return { aTrier, alertes, historique, patientsEnAttente };
  },

  async enregistrerTriage({
    dossierId,
    patientId,
    priorite,
    observations,
    motifChangement,
    estReevaluation,
    alerteId,
    constantesVitales,
  }) {
    let targetId = patientId || alerteId || dossierId;

    if (typeof targetId === 'string' && targetId.startsWith('DOS-')) {
      const res = await apiRequest('/patients');
      const found = (res.patients || []).find((p) => p.numeroDossier === targetId);
      if (found) targetId = found.id;
    }

    await apiRequest(`/patients/${targetId}/triage`, {
      method: 'PATCH',
      body: JSON.stringify({
        priorite,
        observationsTriage: estReevaluation
          ? `Réévaluation : ${motifChangement || observations || ''}`
          : observations || '',
        constantesVitales: constantesVitales || {},
      }),
    });

    if (estReevaluation) {
      await apiRequest(`/patients/${targetId}/aggravation`, {
        method: 'PATCH',
      }).catch((err) => {
        console.error('Acquittement alerte aggravation non effectué :', err);
      });
    }

    window.dispatchEvent(new Event('dossicom:db-updated'));
    return { dossierId: targetId, priorite };
  },

  async getMedecinData() {
    const res = await apiRequest('/patients');
    return (res.patients || [])
      .filter((p) => ['en_attente_consultation', 'en_consultation'].includes(p.statut))
      .map((p) => ({
        id: p.id,
        numeroDossier: p.numeroDossier,
        patient: `${p.nom.toUpperCase()} ${p.prenom}`,
        age: p.age ?? 0,
        salle: p.litActuel?.numeroBox || 'Box disponible',
        priorite: p.dossierActif?.priorite || 'P3',
        arrivee: formatHeure(p.dateArrivee),
        motifTriage: `${p.dossierActif?.motifAdmission || ''}${
          p.dossierActif?.observationsTriage ? ` — ${p.dossierActif.observationsTriage}` : ''
        }`,
        observations: p.dossierActif?.compteRendu
          ? [
              {
                heure: formatHeure(p.dossierActif.dateConsultation || p.dateArrivee),
                texte: p.dossierActif.compteRendu,
              },
            ]
          : [],
        examens: (p.dossierActif?.prescriptions || []).map((lib, index) => ({
          id: `EX-${index + 1}`,
          libelle: lib,
          statut: 'Prescrit',
          resultat: 'En cours',
        })),
        historiquePassages: [],
      }));
  },

  async ajouterObservationMedecin(patientId, texte) {
    await apiRequest(`/patients/${patientId}/consultation`, {
      method: 'PATCH',
      body: JSON.stringify({
        compteRendu: texte,
        terminerConsultation: false,
      }),
    });
    window.dispatchEvent(new Event('dossicom:db-updated'));
  },

  async prescrireExamen(patientId, libelle) {
    const current = await apiRequest(`/patients/${patientId}`);
    const existing = current.patient?.dossierActif?.prescriptions || [];
    await apiRequest(`/patients/${patientId}/consultation`, {
      method: 'PATCH',
      body: JSON.stringify({
        prescriptions: [...existing, libelle],
        terminerConsultation: false,
      }),
    });
    window.dispatchEvent(new Event('dossicom:db-updated'));
  },

  async demanderReevaluationMedecin(patientId, motif) {
    await apiRequest(`/patients/${patientId}/consultation`, {
      method: 'PATCH',
      body: JSON.stringify({
        compteRendu: `Demande de réévaluation infirmière : ${motif}`,
        terminerConsultation: false,
      }),
    });
    window.dispatchEvent(new Event('dossicom:db-updated'));
  },

  async cloturerDossier(patientId, issueCloture, consignesSortie) {
    const orientation =
      issueCloture?.toLowerCase().includes('hospital')
        ? 'hospitalisation'
        : 'retour_domicile';

    await apiRequest(`/patients/${patientId}/consultation`, {
      method: 'PATCH',
      body: JSON.stringify({
        diagnostic: issueCloture || 'Sortie validée',
        compteRendu: consignesSortie?.trim() || issueCloture || 'Sortie des urgences',
        orientationSortie: orientation,
        terminerConsultation: true,
      }),
    });
    window.dispatchEvent(new Event('dossicom:db-updated'));
  },

  async getPatientDashboardData(user = null) {
    // Propage les erreurs API au lieu de simuler "aucun dossier"
    const res = await apiRequest('/patients');
    const patients = res.patients || [];

    const db = getLocalDB();
    const myPatients = user
      ? patients.filter((p) => patientMatchesUser(p, user))
      : [];

    const actif = myPatients.find((p) => p.statut !== 'sorti') || null;
    const historique = myPatients
      .filter((p) => p.statut === 'sorti')
      .map((p) => ({
        id: p.id,
        numero: p.numeroDossier,
        date: p.dateSortie || p.dateArrivee,
        motif: p.dossierActif?.motifAdmission || 'Consultation aux urgences',
        consignes: p.dossierActif?.compteRendu || p.dossierActif?.diagnostic || '',
      }));

    // Temporaire (localStorage) tant que les routes PostgreSQL /reclamations ne sont pas créées
    const reclamations = user
      ? (db.reclamations || []).filter((r) => reclamationMatchesUser(r, user))
      : [];

    const dossierActif = actif
      ? {
          id: actif.id,
          numero: actif.numeroDossier,
          statut: actif.statut,
          etapeIndex: mapEtapePatient(actif.statut),
          motif: actif.dossierActif?.motifAdmission || 'Admission aux urgences',
          niveauUrgence: actif.dossierActif?.priorite || null,
          position: actif.position ?? actif.rang ?? null,
          box: actif.litActuel?.numeroBox || null,
          medecin: actif.dossierActif?.medecinResponsable?.name || null,
          heureArrivee: formatHeure(actif.dateArrivee),
          createdAt: actif.dateArrivee,
          consignes: actif.dossierActif?.compteRendu || '',
          examensAutorises: Array.isArray(actif.dossierActif?.examensAutorises)
            ? actif.dossierActif.examensAutorises
            : [],
        }
      : null;

    return {
      dossierActif,
      historique,
      reclamations,
    };
  },

  async signalerAggravation(patientIdOrDossier, motif = '') {
    let targetId = patientIdOrDossier;

    if (!targetId) {
      throw new Error('Aucun dossier patient actif n’est identifié.');
    }

    if (String(targetId).startsWith('DOS-')) {
      const res = await apiRequest('/patients');
      const found = (res.patients || []).find(
        (p) => p.numeroDossier === String(targetId)
      );
      if (!found?.id) {
        throw new Error(`Dossier ${targetId} introuvable côté serveur.`);
      }
      targetId = found.id;
    }

    await apiRequest(`/patients/${targetId}/aggravation`, {
      method: 'POST',
      body: JSON.stringify(motif ? { motif } : {}),
    });
    window.dispatchEvent(new Event('dossicom:db-updated'));
  },

  // Alias utilisé par PatientDashboard.jsx
  async signalerAggravationPatient({ dossierId, motif }) {
    return this.signalerAggravation(dossierId, motif);
  },

  // Temporaire (localStorage) — à migrer vers PostgreSQL pour un usage multi-postes
  async envoyerAvisOuReclamation({ type, objet, message, user }) {
    const db = getLocalDB();
    const cleanMessage = String(message || '').trim();
    const cleanObjet = String(objet || '').trim();
    const normalizedType = normalizeText(type);

    let libelleType = 'Réclamation';
    if (normalizedType === 'avis') {
      libelleType = 'Avis';
    } else if (normalizedType.includes('sug')) {
      libelleType = 'Suggestion';
    }

    const nouvelleEntree = {
      id: `REC-${Date.now()}`,
      type: libelleType,
      objet:
        cleanObjet ||
        cleanMessage.slice(0, 36) + (cleanMessage.length > 36 ? '…' : ''),
      statut: 'Nouveau',
      message: cleanMessage,
      reponse: 'En attente de lecture par le responsable.',
      date: new Date().toISOString(),
      userId: user?.id || user?._id || null,
      patientEmail: (user?.email || user?.identifiant || '').trim().toLowerCase(),
      patientNom:
        `${user?.prenom || ''} ${user?.nom || ''}`.trim() ||
        user?.name ||
        'Patient',
    };

    db.reclamations = [nouvelleEntree, ...(db.reclamations || [])];
    saveLocalDB(db);
    window.dispatchEvent(new Event('dossicom:db-updated'));
    return nouvelleEntree;
  },

  async getResponsableData() {
    const resPatients = await apiRequest('/patients');
    const resLits = await apiRequest('/lits');
    const db = getLocalDB();

    const list = resPatients.patients || [];
    const litsRaw = Array.isArray(resLits)
      ? resLits
      : resLits?.data || resLits?.lits || [];

    const salles = litsRaw.map((lit) => ({
      id: lit.id,
      nom: lit.codeBox || lit.numeroBox || lit.nom || `Box ${lit.id}`,
      zone: lit.zone || '',
      etat: lit.statut === 'maintenance' ? 'maintenance' : 'operationnelle',
      etatAffichage:
        lit.statut === 'maintenance' ? 'En maintenance' : 'Opérationnelle',
      patientActuel: lit.patientAffecte || null,
      depuis: lit.statut === 'maintenance' ? 'En cours' : '—',
    }));

    const journal = list.map((p) => ({
      heure: formatHeure(p.dateSortie || p.dossierActif?.dateTriage || p.dateArrivee),
      utilisateur:
        p.dossierActif?.medecinResponsable?.name ||
        p.dossierActif?.triageEffectuePar?.name ||
        'Accueil',
      evenement: `Dossier ${p.statut.replaceAll('_', ' ')} (${p.dossierActif?.motifAdmission || 'Urgences'})`,
      objet: p.numeroDossier,
      type: p.statut === 'sorti' ? 'cloture' : 'passage',
    }));

    return {
      patientsEnAttente: list.filter((p) => p.statut !== 'sorti').length,
      salles,
      reclamations: db.reclamations || [],
      journal,
    };
  },

  // Temporaire (localStorage) — à migrer vers PostgreSQL pour un usage multi-postes
  async repondreReclamation(id, texteReponse) {
    const db = getLocalDB();
    const rec = (db.reclamations || []).find((r) => r.id === id);
    if (!rec) {
      throw new Error(`Réclamation ${id} introuvable.`);
    }
    rec.statut = 'Traité';
    rec.reponse = texteReponse;
    saveLocalDB(db);
    window.dispatchEvent(new Event('dossicom:db-updated'));
  },

  // Bascule réelle maintenance ↔ disponible, sans avaler les erreurs
  async toggleMaintenanceSalle(salleId, etatActuel) {
    const nouveauStatut =
      etatActuel === 'maintenance' ? 'disponible' : 'maintenance';

    await apiRequest(`/lits/${salleId}/statut`, {
      method: 'PATCH',
      body: JSON.stringify({ statut: nouveauStatut }),
    });
    window.dispatchEvent(new Event('dossicom:db-updated'));
  },

  // Temporaire (localStorage) — à migrer vers PostgreSQL pour un usage multi-postes
  async signalerProblemeService({ auteurRole, categorie, salle, urgence, description }) {
    const db = getLocalDB();
    const nextId = `SIG-${Date.now()}`;
    const libelleRole = auteurRole === 'medecin' ? 'Médecin' : 'Infirmier';
    const nouveau = {
      id: nextId,
      type: `Signalement (${libelleRole})`,
      objet: `${categorie}${salle ? ` · ${salle}` : ''} [${urgence}]`,
      statut: 'Nouveau',
      message: description.trim(),
      reponse: 'En attente de prise en charge par le responsable.',
      date: new Date().toISOString(),
    };
    db.reclamations = [nouveau, ...(db.reclamations || [])];
    saveLocalDB(db);
    window.dispatchEvent(new Event('dossicom:db-updated'));
    return nouveau;
  },
};

export default urgenceService;