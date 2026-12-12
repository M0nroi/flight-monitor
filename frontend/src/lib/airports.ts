export interface AirportMeta {
  code: string;
  city: string;
  name: string;
  country: string;
  flag: string;
  region: "Brasil" | "Europa" | "América do Norte" | "América do Sul" | "Oriente Médio & Ásia";
  suggestedAlertPrice: number;
}

export const GLOBAL_AIRPORTS: AirportMeta[] = [
  // Brasil (Origens e Destinos Nacionais)
  { code: "GRU", city: "São Paulo", name: "Guarulhos Intl", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1500 },
  { code: "VCP", city: "Campinas", name: "Viracopos Intl", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1500 },
  { code: "CGH", city: "São Paulo", name: "Congonhas", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1200 },
  { code: "GIG", city: "Rio de Janeiro", name: "Galeão Intl", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1400 },
  { code: "SDU", city: "Rio de Janeiro", name: "Santos Dumont", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1200 },
  { code: "BSB", city: "Brasília", name: "Juscelino Kubitschek", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1300 },
  { code: "CNF", city: "Belo Horizonte", name: "Confins Intl", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1400 },
  { code: "REC", city: "Recife", name: "Guararapes", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1600 },
  { code: "SSA", city: "Salvador", name: "Deputado Luís Eduardo", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1500 },
  { code: "FOR", city: "Fortaleza", name: "Pinto Martins", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1600 },
  { code: "POA", city: "Porto Alegre", name: "Salgado Filho", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1400 },
  { code: "CWB", city: "Curitiba", name: "Afonso Pena", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1200 },
  { code: "FLN", city: "Florianópolis", name: "Hercílio Luz", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1300 },
  { code: "BEL", city: "Belém", name: "Val-de-Cans", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1700 },
  { code: "MAO", city: "Manaus", name: "Eduardo Gomes", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1900 },
  { code: "NAT", city: "Natal", name: "São Gonçalo do Amarante", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1600 },
  { code: "MCZ", city: "Maceió", name: "Zumbi dos Palmares", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1600 },
  { code: "GYN", city: "Goiânia", name: "Santa Genoveva", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1300 },
  { code: "VIX", city: "Vitória", name: "Eurico de Aguiar Salles", country: "Brasil", flag: "🇧🇷", region: "Brasil", suggestedAlertPrice: 1200 },

  // Europa (Portugal, Península Ibérica e Hubs)
  { code: "LIS", city: "Lisboa", name: "Humberto Delgado", country: "Portugal", flag: "🇵🇹", region: "Europa", suggestedAlertPrice: 5000 },
  { code: "OPO", city: "Porto", name: "Francisco Sá Carneiro", country: "Portugal", flag: "🇵🇹", region: "Europa", suggestedAlertPrice: 5000 },
  { code: "FAO", city: "Faro (Algarve)", name: "Aeroporto de Faro", country: "Portugal", flag: "🇵🇹", region: "Europa", suggestedAlertPrice: 5200 },
  { code: "MAD", city: "Madri", name: "Adolfo Suárez Barajas", country: "Espanha", flag: "🇪🇸", region: "Europa", suggestedAlertPrice: 4800 },
  { code: "BCN", city: "Barcelona", name: "El Prat", country: "Espanha", flag: "🇪🇸", region: "Europa", suggestedAlertPrice: 4900 },
  { code: "SVQ", city: "Sevilha", name: "San Pablo", country: "Espanha", flag: "🇪🇸", region: "Europa", suggestedAlertPrice: 5000 },
  { code: "AGP", city: "Málaga", name: "Costa del Sol", country: "Espanha", flag: "🇪🇸", region: "Europa", suggestedAlertPrice: 5000 },
  { code: "FCO", city: "Roma", name: "Fiumicino", country: "Itália", flag: "🇮🇹", region: "Europa", suggestedAlertPrice: 5200 },
  { code: "MXP", city: "Milão", name: "Malpensa", country: "Itália", flag: "🇮🇹", region: "Europa", suggestedAlertPrice: 5000 },
  { code: "VCE", city: "Veneza", name: "Marco Polo", country: "Itália", flag: "🇮🇹", region: "Europa", suggestedAlertPrice: 5400 },
  { code: "CDG", city: "Paris", name: "Charles de Gaulle", country: "França", flag: "🇫🇷", region: "Europa", suggestedAlertPrice: 5200 },
  { code: "ORY", city: "Paris", name: "Orly (Hub Azul VCP)", country: "França", flag: "🇫🇷", region: "Europa", suggestedAlertPrice: 5000 },
  { code: "LHR", city: "Londres", name: "Heathrow", country: "Reino Unido", flag: "🇬🇧", region: "Europa", suggestedAlertPrice: 5400 },
  { code: "AMS", city: "Amsterdã", name: "Schiphol", country: "Holanda", flag: "🇳🇱", region: "Europa", suggestedAlertPrice: 5200 },
  { code: "FRA", city: "Frankfurt", name: "Frankfurt Intl", country: "Alemanha", flag: "🇩🇪", region: "Europa", suggestedAlertPrice: 5200 },
  { code: "MUC", city: "Munique", name: "Franz Josef Strauss", country: "Alemanha", flag: "🇩🇪", region: "Europa", suggestedAlertPrice: 5300 },
  { code: "BER", city: "Berlim", name: "Brandenburg", country: "Alemanha", flag: "🇩🇪", region: "Europa", suggestedAlertPrice: 5400 },
  { code: "ZRH", city: "Zurique", name: "Zurich Airport", country: "Suíça", flag: "🇨🇭", region: "Europa", suggestedAlertPrice: 5500 },
  { code: "DUB", city: "Dublin", name: "Dublin Airport", country: "Irlanda", flag: "🇮🇪", region: "Europa", suggestedAlertPrice: 5300 },
  { code: "BRU", city: "Bruxelas", name: "Brussels Airport", country: "Bélgica", flag: "🇧🇪", region: "Europa", suggestedAlertPrice: 5300 },
  { code: "ATH", city: "Atenas", name: "Eleftherios Venizelos", country: "Grécia", flag: "🇬🇷", region: "Europa", suggestedAlertPrice: 5800 },
  { code: "IST", city: "Istambul", name: "Istanbul Airport", country: "Turquia", flag: "🇹🇷", region: "Europa", suggestedAlertPrice: 5800 },

  // América do Norte & Caribe
  { code: "MIA", city: "Miami", name: "Miami Intl", country: "Estados Unidos", flag: "🇺🇸", region: "América do Norte", suggestedAlertPrice: 3400 },
  { code: "MCO", city: "Orlando", name: "Orlando Intl", country: "Estados Unidos", flag: "🇺🇸", region: "América do Norte", suggestedAlertPrice: 3600 },
  { code: "FLL", city: "Fort Lauderdale", name: "Hollywood Intl (Azul VCP)", country: "Estados Unidos", flag: "🇺🇸", region: "América do Norte", suggestedAlertPrice: 3400 },
  { code: "JFK", city: "Nova York", name: "John F. Kennedy", country: "Estados Unidos", flag: "🇺🇸", region: "América do Norte", suggestedAlertPrice: 4200 },
  { code: "EWR", city: "Nova York", name: "Newark Liberty", country: "Estados Unidos", flag: "🇺🇸", region: "América do Norte", suggestedAlertPrice: 4200 },
  { code: "BOS", city: "Boston", name: "Logan Intl", country: "Estados Unidos", flag: "🇺🇸", region: "América do Norte", suggestedAlertPrice: 4400 },
  { code: "ORD", city: "Chicago", name: "O'Hare Intl", country: "Estados Unidos", flag: "🇺🇸", region: "América do Norte", suggestedAlertPrice: 4500 },
  { code: "LAX", city: "Los Angeles", name: "LAX Intl", country: "Estados Unidos", flag: "🇺🇸", region: "América do Norte", suggestedAlertPrice: 4800 },
  { code: "LAS", city: "Las Vegas", name: "Harry Reid Intl", country: "Estados Unidos", flag: "🇺🇸", region: "América do Norte", suggestedAlertPrice: 4800 },
  { code: "YYZ", city: "Toronto", name: "Pearson Intl", country: "Canadá", flag: "🇨🇦", region: "América do Norte", suggestedAlertPrice: 4500 },
  { code: "CUN", city: "Cancún", name: "Cancún Intl", country: "México", flag: "🇲🇽", region: "América do Norte", suggestedAlertPrice: 3600 },

  // América do Sul
  { code: "EZE", city: "Buenos Aires", name: "Ezeiza Intl", country: "Argentina", flag: "🇦🇷", region: "América do Sul", suggestedAlertPrice: 1800 },
  { code: "SCL", city: "Santiago", name: "Arturo Merino Benítez", country: "Chile", flag: "🇨🇱", region: "América do Sul", suggestedAlertPrice: 1700 },
  { code: "MVD", city: "Montevidéu", name: "Carrasco", country: "Uruguai", flag: "🇺🇾", region: "América do Sul", suggestedAlertPrice: 1600 },
  { code: "LIM", city: "Lima", name: "Jorge Chávez", country: "Peru", flag: "🇵🇪", region: "América do Sul", suggestedAlertPrice: 2200 },
  { code: "BOG", city: "Bogotá", name: "El Dorado", country: "Colômbia", flag: "🇨🇴", region: "América do Sul", suggestedAlertPrice: 2400 },

  // Oriente Médio & Ásia
  { code: "DXB", city: "Dubai", name: "Dubai Intl", country: "Emirados Árabes", flag: "🇦🇪", region: "Oriente Médio & Ásia", suggestedAlertPrice: 6200 },
  { code: "DOH", city: "Doha", name: "Hamad Intl", country: "Catar", flag: "🇶🇦", region: "Oriente Médio & Ásia", suggestedAlertPrice: 6200 },
  { code: "NRT", city: "Tóquio", name: "Narita Intl", country: "Japão", flag: "🇯🇵", region: "Oriente Médio & Ásia", suggestedAlertPrice: 7200 },
];

export const AIRPORT_INDEX: Record<string, AirportMeta> = Object.fromEntries(
  GLOBAL_AIRPORTS.map((a) => [a.code, a])
);

export function getAirportMeta(code: string): AirportMeta {
  const upper = (code || "").trim().toUpperCase();
  return (
    AIRPORT_INDEX[upper] || {
      code: upper,
      city: upper,
      name: `Aeroporto ${upper}`,
      country: "Internacional",
      flag: "🌐",
      region: "Europa",
      suggestedAlertPrice: 4500,
    }
  );
}
