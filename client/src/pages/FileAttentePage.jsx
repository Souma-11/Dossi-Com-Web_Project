import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import PriorityBadge from '../components/ui/PriorityBadge';
import { urgenceService } from '../services/urgenceService';

const FILTRES_STATUT = ['Tous', 'Nouveau', 'En attente', 'En consultation'];

const normaliserStatut = (statut = '') => {
  const s = String(statut).trim().toLowerCase();
  if (
    s === 'sorti' ||
    s.includes('clot') ||
    s.includes('clôt') ||
    s.includes('termin')
  ) {
    return 'Sorti';
  }
  if (
    s === 'en_attente_triage' ||
    s === 'nouveau' ||
    s.includes('à trier') ||
    s.includes('a trier')
  ) {
    return 'Nouveau';
  }
  if (
    s === 'en_attente_consultation' ||
    s === 'en_attente' ||
    s.includes('attente') ||
    s.includes('trié') ||
    s === 'trie'
  ) {
    return 'En attente';
  }
  if (s === 'en_consultation' || s.includes('consult')) {
    return 'En consultation';
  }
  return statut || 'Nouveau';
};

const getNomPatient = (item) => {
  if (item.nom || item.prenom) {
    return `${item.nom ? item.nom.toUpperCase() : ''} ${item.prenom || ''}`.trim();
  }
  return item.patient || item.patientNom || 'Patient';
};

const estSalleLibre = (statut) => {
  const s = String(statut || '').toLowerCase();
  return (
    s.includes('disponible') ||
    s.includes('libre') ||
    s.includes('operationnelle') ||
    s.includes('opérationnelle')
  );
};

const getBadgeSalle = (statut) => {
  const s = String(statut || '').toLowerCase();
  if (s.includes('maintenance') || s.includes('hors')) {
    return 'bg-[#C8102E]/15 text-[#C8102E]';
  }
  if (s.includes('occup') || s.includes('utilis')) {
    return 'bg-[#B85C00]/15 text-[#B85C00]';
  }
  return 'bg-[#1B7F4B]/15 text-[#1B7F4B]';
};

export default function FileAttentePage() {
  const { user } = useAuth();
  const role = user?.role || '';
  const isAccueil = role === 'accueil';

  const [patients, setPatients] = useState([]);
  const [salles, setSalles] = useState([]);
  const [filtreStatut, setFiltreStatut] = useState('Tous');
  const [recherche, setRecherche] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let isMounted = true;

    const loadFileAttente = async () => {
      try {
        let listePatients = [];
        let listeSalles = [];

        // Priorité au point d'entrée unifié (GET /api/patients filtré par rôle côté backend)
        if (typeof urgenceService.getFileAttenteData === 'function') {
          const res = await urgenceService.getFileAttenteData();
          listePatients = res?.patients || (Array.isArray(res) ? res : []);
          if (Array.isArray(res?.salles)) listeSalles = res.salles;
        } else if (role === 'accueil' && typeof urgenceService.getAccueilData === 'function') {
          const accueilData = await urgenceService.getAccueilData();
          listePatients = accueilData?.patients || [];
        } else if (role === 'infirmier' && typeof urgenceService.getInfirmierData === 'function') {
          const infData = await urgenceService.getInfirmierData();
          listePatients = infData?.patients || infData?.aTrier || [];
        } else if (role === 'medecin' && typeof urgenceService.getMedecinData === 'function') {
          const medData = await urgenceService.getMedecinData();
          listePatients = medData?.patients || medData?.dossiers || [];
        } else if (role === 'responsable' && typeof urgenceService.getResponsableData === 'function') {
          const respData = await urgenceService.getResponsableData();
          listePatients = respData?.patients || [];
          listeSalles = Array.isArray(respData?.salles) ? respData.salles : [];
        }

        const normalises = listePatients.map((p) => ({
          ...p,
          dossier: p.dossier || p.numero || p.id,
          arrivee: p.arrivee || p.heureArrivee || '—',
          priorite: p.priorite || p.niveauUrgence || null,
          statut: normaliserStatut(p.statut),
        }));

        if (isMounted) {
          setPatients(normalises);
          setSalles(listeSalles);
          setErrorMsg('');
        }
      } catch (err) {
        if (isMounted) {
          setErrorMsg(
            err?.message || 'Impossible de charger la file d’attente pour le moment.'
          );
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    loadFileAttente();
    window.addEventListener('dossicom:db-updated', loadFileAttente);
    return () => {
      isMounted = false;
      window.removeEventListener('dossicom:db-updated', loadFileAttente);
    };
  }, [role]);

  const patientsActifs = patients.filter((p) => p.statut !== 'Sorti');

  const patientsFiltres = patientsActifs.filter((p) => {
    const texte = `${p.dossier || ''} ${getNomPatient(p)}`.toLowerCase();
    if (!texte.includes(recherche.toLowerCase())) return false;
    if (filtreStatut === 'Tous') return true;
    return p.statut === filtreStatut;
  });

  const nbNouveaux = patientsActifs.filter((p) => p.statut === 'Nouveau').length;
  const nbEnAttente = patientsActifs.filter((p) => p.statut === 'En attente').length;
  const nbEnConsultation = patientsActifs.filter(
    (p) => p.statut === 'En consultation'
  ).length;
  const sallesLibres = salles.filter((s) =>
    estSalleLibre(s.etatAffichage || s.statut || s.etat)
  ).length;

  const badgeStatut = (statut) => {
    if (statut === 'En consultation') {
      return 'bg-[#0E7C86]/15 text-[#0E7C86] border border-[#0E7C86]/30';
    }
    if (statut === 'En attente') {
      return 'bg-[#0B4F9E]/15 text-[#0B4F9E] border border-[#0B4F9E]/30';
    }
    return 'bg-[#EEF3F9] text-[#0B2A5B] border border-[#D5DEEA]';
  };

  return (
    <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* En-tête */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1>File d’attente et ressources</h1>
          <p className="text-caption mt-1">
            {isAccueil
              ? 'Suivi administratif en temps réel des passages (secret médical protégé)'
              : 'Suivi en temps réel de la file active et disponibilité des salles de soins'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isAccueil && (
            <Link
              to="/accueil/nouveau-patient"
              className="btn-primary px-4 py-2 text-sm"
            >
              + Nouveau patient
            </Link>
          )}
          <Link
            to={role ? `/${role}` : '/'}
            className="btn-secondary px-4 py-2 text-sm"
          >
            ← Retour à mon espace
          </Link>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="dossi-card border-l-4 border-l-[#C8102E] p-4 flex items-center justify-between gap-4"
        >
          <p className="text-sm font-medium text-[#C8102E]">{errorMsg}</p>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('dossicom:db-updated'))}
            className="text-xs font-semibold text-[#0B2A5B] hover:underline shrink-0 cursor-pointer"
          >
            Réessayer
          </button>
        </div>
      )}

      {/* 4 Indicateurs clés de la file */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="dossi-kpi kpi-navy p-5">
          <p className="text-3xl font-bold text-[#0B2A5B] tabular-nums">
            {String(nbNouveaux).padStart(2, '0')}
          </p>
          <p className="text-sm font-medium text-[#5B6675] mt-1">
            À orienter / Trier
          </p>
        </div>

        <div className="dossi-kpi kpi-institutional p-5">
          <p className="text-3xl font-bold text-[#0B4F9E] tabular-nums">
            {String(nbEnAttente).padStart(2, '0')}
          </p>
          <p className="text-sm font-medium text-[#5B6675] mt-1">
            En salle d’attente
          </p>
        </div>

        <div className="dossi-kpi kpi-turquoise p-5">
          <p className="text-3xl font-bold text-[#0E7C86] tabular-nums">
            {String(nbEnConsultation).padStart(2, '0')}
          </p>
          <p className="text-sm font-medium text-[#5B6675] mt-1">
            En consultation
          </p>
        </div>

        <div className="dossi-kpi kpi-navy p-5">
          <p className="text-3xl font-bold text-[#0B2A5B] tabular-nums">
            {salles.length > 0
              ? `${String(sallesLibres).padStart(2, '0')} / ${String(
                  salles.length
                ).padStart(2, '0')}`
              : String(patientsActifs.length).padStart(2, '0')}
          </p>
          <p className="text-sm font-medium text-[#5B6675] mt-1">
            {salles.length > 0 ? 'Salles disponibles' : 'Total dossiers actifs'}
          </p>
        </div>
      </section>

      {/* Barre de recherche et filtres */}
      <section className="dossi-card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <label htmlFor="recherche-file" className="sr-only">
            Rechercher un dossier ou un patient
          </label>
          <input
            id="recherche-file"
            type="search"
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Filtrer par n° de dossier, nom ou prénom..."
            className="w-full rounded-lg border border-[#D5DEEA] bg-white pl-10 pr-4 py-2 text-sm text-slate-900 focus:border-[#0B4F9E] focus:outline-none focus:ring-2 focus:ring-[#0B4F9E]/20"
          />
          <svg
            className="w-4 h-4 text-[#5B6675] absolute left-3.5 top-2.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {FILTRES_STATUT.map((statut) => (
            <button
              key={statut}
              type="button"
              onClick={() => setFiltreStatut(statut)}
              className={`px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                filtreStatut === statut
                  ? 'bg-[#0B2A5B] text-white'
                  : 'bg-[#EEF3F9] text-[#5B6675] hover:text-[#0B2A5B]'
              }`}
            >
              {statut}
            </button>
          ))}
        </div>
      </section>

      {/* Tableau de la file d'attente */}
      <section className="dossi-card overflow-hidden">
        <div className="p-5 border-b border-[#D5DEEA] flex items-center justify-between gap-2">
          <div>
            <h2>Patients actuellement dans le circuit ({patientsFiltres.length})</h2>
            <p className="text-caption">
              Mise à jour automatique à chaque admission, triage ou clôture
            </p>
          </div>
          {isAccueil && (
            <span className="px-2.5 py-1 rounded-md bg-[#EEF3F9] border border-[#D5DEEA] text-xs font-semibold text-[#5B6675]">
              Vue administrative
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="dossi-table w-full text-left border-collapse">
            <thead>
              <tr className="text-xs uppercase tracking-wider">
                <th className="py-3.5 px-5 font-semibold">Dossier</th>
                <th className="py-3.5 px-5 font-semibold">Patient</th>
                <th className="py-3.5 px-5 font-semibold">Arrivée</th>
                {!isAccueil && (
                  <th className="py-3.5 px-5 font-semibold">Priorité</th>
                )}
                <th className="py-3.5 px-5 font-semibold">Statut</th>
                <th className="py-3.5 px-5 font-semibold">Attente</th>
                {isAccueil && (
                  <th className="py-3.5 px-5 font-semibold text-right">Dossier</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D5DEEA] text-sm">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#5B6675]">
                    Chargement de la file d’attente...
                  </td>
                </tr>
              ) : patientsFiltres.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#5B6675]">
                    Aucun patient dans la file d’attente pour ce filtre.
                  </td>
                </tr>
              ) : (
                patientsFiltres.map((item) => (
                  <tr key={item.id} className="hover:bg-[#EEF3F9]/50">
                    <td className="py-3.5 px-5 font-bold text-[#0B2A5B] tabular-nums">
                      {item.dossier}
                    </td>
                    <td className="py-3.5 px-5 font-medium text-slate-900">
                      {getNomPatient(item)}
                      {item.age ? (
                        <span className="text-xs text-[#5B6675] ml-1.5">
                          ({item.age} ans)
                        </span>
                      ) : null}
                    </td>
                    <td className="py-3.5 px-5 text-[#5B6675] tabular-nums">
                      {item.arrivee}
                    </td>
                    {!isAccueil && (
                      <td className="py-3.5 px-5">
                        {item.priorite ? (
                          <PriorityBadge level={item.priorite} size="sm" />
                        ) : (
                          <span className="text-xs text-[#5B6675]">
                            En attente triage
                          </span>
                        )}
                      </td>
                    )}
                    <td className="py-3.5 px-5">
                      <span
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold ${badgeStatut(
                          item.statut
                        )}`}
                      >
                        {item.statut}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 font-semibold text-[#0B2A5B] tabular-nums">
                      {item.attente || '—'}
                    </td>
                    {isAccueil && (
                      <td className="py-3.5 px-5 text-right">
                        <Link
                          to={`/accueil/patient/${item.id}`}
                          className="btn-secondary px-3 py-1.5 text-xs"
                        >
                          Consulter
                        </Link>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* État des salles / ressources si remontées par le service */}
      {salles.length > 0 && (
        <section className="dossi-card p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2>Disponibilité des salles et boxes</h2>
            <span className="text-caption">
              {sallesLibres} disponible(s) sur {salles.length}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {salles.map((salle, idx) => {
              const libelleEtat =
                salle.etatAffichage || salle.statut || salle.etat || 'Disponible';
              return (
                <div
                  key={salle.id || idx}
                  className="rounded-lg border border-[#D5DEEA] bg-[#F8FAFC] p-4 flex items-center justify-between"
                >
                  <div>
                    <p className="font-bold text-sm text-[#0B2A5B]">
                      {salle.nom || salle.libelle || salle.id || `Box ${idx + 1}`}
                    </p>
                    <p className="text-xs text-[#5B6675] mt-0.5">
                      {salle.type || 'Consultation'}
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-md text-xs font-bold ${getBadgeSalle(
                      libelleEtat
                    )}`}
                  >
                    {libelleEtat}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}