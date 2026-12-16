export type ChallengeType = "encode" | "decode";
export interface Challenge { id: string; type: ChallengeType; word: string; points: number; }
export const CHALLENGES: Challenge[] = [
  { id: "c01", type: "encode", word: "HI",     points: 10 },
  { id: "c02", type: "decode", word: "SOS",    points: 10 },
  { id: "c03", type: "encode", word: "SOS",    points: 10 },
  { id: "c04", type: "decode", word: "CAT",    points: 15 },
  { id: "c05", type: "encode", word: "TEA",    points: 15 },
  { id: "c06", type: "decode", word: "DOG",    points: 15 },
  { id: "c07", type: "encode", word: "MORSE",  points: 20 },
  { id: "c08", type: "decode", word: "RADIO",  points: 20 },
  { id: "c09", type: "encode", word: "QUIZ",   points: 25 },
  { id: "c10", type: "decode", word: "SIGNAL", points: 30 },
];
