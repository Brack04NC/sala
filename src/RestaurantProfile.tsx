import { ExternalLink, Utensils } from "lucide-react";
import { restaurantConfig as config } from "./restaurant.config";
export function RestaurantProfile() {
  const details = [
    ["Ragione sociale", config.legalName],
    ["Indirizzo", config.address],
    ["Telefono", config.phone],
    ["Email", config.email],
    ["Sito web", config.website],
    ["Partita IVA", config.vatNumber],
  ].filter(([, value]) => value);
  return (
    <section className="panel restaurant-profile">
      <div className="restaurant-identity">
        <span className="restaurant-logo">
          {config.logo ? (
            <img src={config.logo} alt={`Logo ${config.name}`} />
          ) : (
            <Utensils size={26} />
          )}
        </span>
        <div>
          <span className="section-kicker">IL TUO RISTORANTE</span>
          <h2>{config.name}</h2>
          <p>{config.description}</p>
        </div>
        <span className="tiny-badge">Profilo configurato dal fornitore</span>
      </div>
      {details.length > 0 && (
        <dl>
          {details.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="suite-strip">
        <span className="suite-mark">R</span>
        <div>
          <strong>{config.suite.name}</strong>
          <p>
            <b>{config.suite.room}</b> per la sala · <b>{config.suite.menu}</b>{" "}
            per il menù
          </p>
        </div>
        {config.suite.menuUrl ? (
          <a
            className="button secondary small"
            href={config.suite.menuUrl}
            target="_blank"
            rel="noreferrer"
          >
            Apri {config.suite.menu} <ExternalLink size={14} />
          </a>
        ) : (
          <small>Lume · collegamento da configurare</small>
        )}
      </div>
    </section>
  );
}
