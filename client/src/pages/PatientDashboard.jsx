import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { urgenceService } from '../services/urgenceService';

const ETAPES_PASSAGE = [
  { id: 1, label: 'Enregistré', detail: 'Dossier ouvert à l’accueil' },
  { id: 2, label: 'Trié', detail: 'Évaluation infirmière effectuée' },
  { id: 3, label: 'En consultation', detail: 'Prise en charge médicale' },
  { id: 4, label: 'Sortie', detail: 'Consignes remises' },
];

const getStepIndexFromStatut = (statut = '') => {
  const s = String(statut).toLowerCase();
  if (s === 'sorti' || s.includes('clot') || s.includes('clôt') || s.includes('termin')) {
    return 3;
  }
  if (s === 'en_consultation') {
    return 2;
  }
  if (s === 'en_attente_consultation' || s.includes('tri') || s.includes('priorit')) {
    return 1;
  }
  if (s === 'en_attente_triage') {
    return 0;
  }
  if (s.includes('consult') || s.includes('soin') || s.includes('box')) {
    return 2;
  }
  return 0;
};

const formatDate = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
};

export default function PatientDashboard() {
  const { user } = useAuth();

  const [dossierActif, setDossierActif] = useState(null);
  const [historique, setHistorique] = useState([]);
  const [reclamations, setReclamations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);

  const [formRec, setFormRec] = useState({
    type: 'Avis',
    objet: '',
    message: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');

  useEffect(() => {
    if (!user) return;

    let isMounted = true;

    const fetchPatientData = async () => {
      try {
        const data = await urgenceService.getPatientDashboardData(user);
        if (!isMounted) return;

        setDossierActif(data?.dossierActif || null);
        setHistorique(Array.isArray(data?.historique) ? data.historique : []);
        setReclamations(Array.isArray(data?.reclamations) ? data.reclamations : []);
      } catch {
        if (!isMounted) return;
        setDossierActif(null);
        setHistorique([]);
        setReclamations([]);
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    fetchPatientData();

    const handleDbUpdated = () => {
      setRefreshTick((prev) => prev + 1);
    };

    window.addEventListener('dossicom:db-updated', handleDbUpdated);
    return () => {
      isMounted = false;
      window.removeEventListener('dossicom:db-updated', handleDbUpdated);
    };
  }, [user, refreshTick]);

  const handleRecChange = (e) => {
    const { name, value } = e.target;
    setFormRec((prev) => ({ ...prev, [name]: value }));
    if (formError) setFormError('');
    if (formSuccess) setFormSuccess('');
  };

  const handleRecSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');

    if (!formRec.objet.trim() || !formRec.message.trim()) {
      setFormError('Veuillez renseigner un objet et votre message.');
      return;
    }

    setSubmitting(true);

    try {
      const created = await urgenceService.envoyerAvisOuReclamation({
        type: formRec.type,
        objet: formRec.objet.trim(),
        message: formRec.message.trim(),
        user,
      });

      if (created && !Array.isArray(created)) {
        setReclamations((prev) => [created, ...prev]);
      }

      setFormRec({ type: 'Avis', objet: '', message: '' });
      setFormSuccess('Votre message a bien été transmis au responsable du service.');
    } catch (err) {
      setFormError(err.message || 'Une erreur est survenue lors de l’envoi.');
    } finally {
      setSubmitting(false);
    }
  };

  const currentDossier = user ? dossierActif : null;
  const currentHistorique = user ? historique : [];
  const currentReclamations = user ? reclamations : [];
  const isLoading = Boolean(user) && loading;

  const displayName =
    `${user?.prenom || ''} ${user?.nom || ''}`.trim() ||
    user?.name ||
    user?.email ||
    'Patient';

  const activeStepIndex = currentDossier
    ? getStepIndexFromStatut(currentDossier.statut)
    : -1;

  return (
    <div className="flex-1 bg-[#EEF3F9]/60 py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* En-tête Espace Patient */}
        <div className="rounded-2xl border border-[#D5DEEA] bg-white p-6 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-[#EEF3F9] border border-[#D5DEEA] px-3 py-1 text-xs font-semibold text-[#0E7C86]">
              <span className="h-2 w-2 rounded-full bg-[#0E7C86]" />
              Espace Patient
            </span>
            <h1
              style={{ fontFamily: 'var(--font-title)' }}
              className="mt-2 text-2xl sm:text-3xl font-bold text-[#0B2A5B]"
            >
              Bonjour, {displayName}
            </h1>
            <p className="text-sm text-[#5B6675] mt-1">
              Suivez votre passage en cours, vos visites précédentes et vos échanges avec le service.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`inline-flex items-center rounded-full border px-3 py-1.5 text-xs font-semibold ${
                currentDossier
                  ? 'bg-[#0E7C86]/10 border-[#0E7C86]/30 text-[#0E7C86]'
                  : 'bg-[#F8FAFC] border-[#D5DEEA] text-[#5B6675]'
              }`}
            >
              {currentDossier
                ? `Dossier actif · ${currentDossier.numero || currentDossier.id}`
                : 'Aucun dossier actif'}
            </span>

            <Link
              to="/"
              className="inline-flex items-center justify-center rounded-xl border border-[#D5DEEA] bg-white hover:border-[#0E7C86] text-[#0B2A5B] text-xs font-semibold px-4 py-2 transition-colors"
            >
              Situation du service
            </Link>
          </div>
        </div>

        {/* Bloc 1 : Mon passage en cours */}
        <section className="rounded-2xl border border-[#D5DEEA] bg-white p-6 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-5">
            <div>
              <h2
                style={{ fontFamily: 'var(--font-title)' }}
                className="text-lg font-bold text-[#0B2A5B]"
              >
                Mon passage en cours
              </h2>
              <p className="text-xs text-[#5B6675]">
                État d’avancement de votre prise en charge aux urgences
              </p>
            </div>

            {currentDossier?.niveauUrgence && (
              <span className="inline-flex items-center rounded-full bg-[#0B2A5B] text-white px-3 py-1 text-xs font-semibold">
                Priorité : {currentDossier.niveauUrgence}
              </span>
            )}
          </div>

          {isLoading ? (
            <div className="rounded-xl bg-[#F8FAFC] p-6 text-center text-sm text-[#5B6675]">
              Chargement de votre dossier...
            </div>
          ) : !currentDossier ? (
            <div className="rounded-xl border border-dashed border-[#D5DEEA] bg-[#EEF3F9]/50 p-6 text-center">
              <p className="text-sm font-semibold text-[#0B2A5B]">
                Aucun passage aux urgences en cours
              </p>
              <p className="text-xs text-[#5B6675] mt-1 max-w-lg mx-auto">
                Dès votre enregistrement à l’accueil des urgences, le suivi en temps réel de chaque
                étape (enregistrement, triage, consultation et sortie) apparaîtra automatiquement ici.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {ETAPES_PASSAGE.map((etape, index) => {
                  const isDone = index < activeStepIndex;
                  const isCurrent = index === activeStepIndex;

                  return (
                    <div
                      key={etape.id}
                      className={`rounded-xl border p-4 transition-colors ${
                        isCurrent
                          ? 'border-[#0E7C86] bg-[#0E7C86]/5'
                          : isDone
                            ? 'border-[#0E7C86]/30 bg-white'
                            : 'border-[#D5DEEA] bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                            isCurrent
                              ? 'bg-[#0E7C86] text-white'
                              : isDone
                                ? 'bg-[#0E7C86]/15 text-[#0E7C86]'
                                : 'bg-[#D5DEEA]/70 text-[#5B6675]'
                          }`}
                        >
                          {etape.id}
                        </span>
                        <span
                          className={`text-sm font-semibold ${
                            isCurrent || isDone ? 'text-[#0B2A5B]' : 'text-[#5B6675]'
                          }`}
                        >
                          {etape.label}
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-[#5B6675]">{etape.detail}</p>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[#D5DEEA]">
                <div>
                  <span className="text-xs font-semibold text-[#5B6675]">Motif déclaré</span>
                  <p className="mt-1 text-sm font-medium text-[#0B2A5B]">
                    {currentDossier.motif || 'Non précisé'}
                  </p>
                </div>
                <div>
                  <span className="text-xs font-semibold text-[#5B6675]">Salle / Médecin référent</span>
                  <p className="mt-1 text-sm font-medium text-[#0B2A5B]">
                    {currentDossier.box || currentDossier.medecin || 'Attribution en cours'}
                  </p>
                </div>
                <div>
                  <span className="text-xs font-semibold text-[#5B6675]">Heure d’arrivée</span>
                  <p className="mt-1 text-sm font-medium text-[#0B2A5B]">
                    {currentDossier.heureArrivee || formatDate(currentDossier.createdAt)}
                  </p>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Blocs 2 & 3 : Historique + Avis et réclamations */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Mes passages précédents */}
          <section className="rounded-2xl border border-[#D5DEEA] bg-white p-6 shadow-sm">
            <h2
              style={{ fontFamily: 'var(--font-title)' }}
              className="text-lg font-bold text-[#0B2A5B]"
            >
              Mes passages précédents
            </h2>
            <p className="text-xs text-[#5B6675] mt-0.5 mb-5">
              Historique de vos visites clôturées et consignes médicales associées
            </p>

            {isLoading ? (
              <div className="rounded-xl bg-[#F8FAFC] p-5 text-center text-sm text-[#5B6675]">
                Chargement de l’historique...
              </div>
            ) : currentHistorique.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D5DEEA] bg-[#F8FAFC] p-6 text-center">
                <p className="text-sm font-medium text-[#0B2A5B]">
                  Aucun passage précédent enregistré
                </p>
                <p className="text-xs text-[#5B6675] mt-1">
                  Vos comptes rendus de passage apparaîtront ici après chaque visite aux urgences.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {currentHistorique.map((passage, idx) => (
                  <article
                    key={passage.id || passage._id || passage.numero || idx}
                    className="rounded-xl border border-[#D5DEEA] bg-[#F8FAFC] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#0E7C86]">
                        {passage.numero || `Dossier #${idx + 1}`}
                      </span>
                      <span className="text-xs text-[#5B6675]">
                        {formatDate(passage.date || passage.createdAt)}
                      </span>
                    </div>
                    <h3 className="mt-1.5 text-sm font-semibold text-[#0B2A5B]">
                      {passage.motif || 'Consultation aux urgences'}
                    </h3>
                    {passage.consignes && (
                      <p className="mt-1.5 text-xs text-[#5B6675] leading-relaxed">
                        <strong className="text-[#0B2A5B]">Consignes :</strong> {passage.consignes}
                      </p>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Avis et réclamations */}
          <section className="rounded-2xl border border-[#D5DEEA] bg-white p-6 shadow-sm flex flex-col">
            <h2
              style={{ fontFamily: 'var(--font-title)' }}
              className="text-lg font-bold text-[#0B2A5B]"
            >
              Avis et réclamations
            </h2>
            <p className="text-xs text-[#5B6675] mt-0.5 mb-5">
              Partagez votre retour d’expérience ou signalez un dysfonctionnement au responsable
            </p>

            <form onSubmit={handleRecSubmit} className="space-y-3 mb-6">
              {formError && (
                <div className="rounded-xl border border-[#C8102E]/30 bg-[#C8102E]/10 px-3.5 py-2.5 text-xs font-medium text-[#C8102E]">
                  {formError}
                </div>
              )}

              {formSuccess && (
                <div className="rounded-xl border border-[#0E7C86]/30 bg-[#0E7C86]/10 px-3.5 py-2.5 text-xs font-medium text-[#0E7C86]">
                  {formSuccess}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="rec-type" className="block text-xs font-semibold text-[#0B2A5B] mb-1">
                    Catégorie
                  </label>
                  <select
                    id="rec-type"
                    name="type"
                    value={formRec.type}
                    onChange={handleRecChange}
                    className="w-full rounded-xl border border-[#D5DEEA] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#0E7C86] focus:outline-none focus:ring-2 focus:ring-[#0E7C86]/20"
                  >
                    <option value="Avis">Avis</option>
                    <option value="Réclamation">Réclamation</option>
                    <option value="Suggestion">Suggestion</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="rec-objet" className="block text-xs font-semibold text-[#0B2A5B] mb-1">
                    Objet
                  </label>
                  <input
                    id="rec-objet"
                    name="objet"
                    type="text"
                    value={formRec.objet}
                    onChange={handleRecChange}
                    placeholder="Ex. Temps d’attente, qualité de l’accueil..."
                    className="w-full rounded-xl border border-[#D5DEEA] bg-white px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0E7C86] focus:outline-none focus:ring-2 focus:ring-[#0E7C86]/20"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="rec-message" className="block text-xs font-semibold text-[#0B2A5B] mb-1">
                  Message
                </label>
                <textarea
                  id="rec-message"
                  name="message"
                  rows={3}
                  value={formRec.message}
                  onChange={handleRecChange}
                  placeholder="Décrivez votre retour ou votre demande..."
                  className="w-full rounded-xl border border-[#D5DEEA] bg-white px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0E7C86] focus:outline-none focus:ring-2 focus:ring-[#0E7C86]/20 resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center justify-center rounded-xl bg-[#0E7C86] hover:bg-[#1FAFB5] text-white text-sm font-semibold px-4 py-2.5 transition-colors disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Envoi en cours...' : 'Envoyer mon message'}
              </button>
            </form>

            {/* Liste des réclamations du patient */}
            <div className="pt-4 border-t border-[#D5DEEA]">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#5B6675] mb-3">
                Mes messages envoyés
              </h3>

              {isLoading ? (
                <div className="rounded-xl bg-[#F8FAFC] p-4 text-center text-sm text-[#5B6675]">
                  Chargement...
                </div>
              ) : currentReclamations.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#D5DEEA] bg-[#F8FAFC] p-5 text-center text-xs text-[#5B6675]">
                  Vous n’avez encore envoyé aucun avis ou réclamation.
                </div>
              ) : (
                <div className="space-y-3">
                  {currentReclamations.map((rec, idx) => (
                    <article
                      key={rec.id || rec._id || idx}
                      className="rounded-xl border border-[#D5DEEA] bg-[#F8FAFC] p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#0B2A5B]">
                          {rec.type ? `${rec.type} · ` : ''}
                          {rec.objet || `Message n° ${idx + 1}`}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            rec.statut === 'Traité'
                              ? 'bg-[#0E7C86]/10 text-[#0E7C86]'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {rec.statut || 'Nouveau'}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs text-[#5B6675] leading-relaxed">
                        {rec.message}
                      </p>
                      {rec.reponse && (
                        <p className="mt-2 rounded-lg bg-white border border-[#D5DEEA] px-3 py-2 text-xs text-[#0B2A5B]">
                          <strong className="text-[#0E7C86]">Réponse du service :</strong>{' '}
                          {rec.reponse}
                        </p>
                      )}
                      <p className="mt-2 text-[11px] text-[#94A3B8]">
                        Envoyé le {formatDate(rec.date || rec.createdAt)}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}