import { describe, expect, it } from 'vitest';
import { withoutCoverVersions, type Release } from '../src/lib/coverVersions';

const album = (title: string, artistName: string, trackCount?: number): Release => ({ title, artistName, trackCount });
const kept = (query: string, found: Release[], catalog: Release[] = []) =>
  withoutCoverVersions(found, catalog, query).map(({ title, artistName }) => `${title} | ${artistName}`);

describe('cover versions in search results', () => {
  it('drops re-recordings and keeps every edition by the artist', () => {
    expect(kept('the life of a showgirl', [
      album('The Life of a Showgirl', 'Taylor Swift', 12),
      album('The Life of a Showgirl + Acoustic Collection', 'Taylor Swift', 19),
      album('The Life of a Showgirl: Piano Instrumentals', 'Minnz Piano', 12),
      album('the life of a showgirl, but lofi', 'Louisette', 12),
      album('The Life of a Showgirl (432Hz)', 'SHHLAX', 5),
      album('The Life of a Showgirl', 'Pavid Vermin', 12),
      album('The Life of a Showgirl', 'Lunara Rey', 4),
    ])).toEqual(['The Life of a Showgirl | Taylor Swift', 'The Life of a Showgirl + Acoustic Collection | Taylor Swift']);
  });

  it('knows the original from the catalog, and when it is ranked lower', () => {
    expect(kept('brat', [album('Brat (Piano Version)', 'Someone')], [album('BRAT', 'Charli xcx')])).toEqual([]);
    expect(kept('brat', [album('Brat (Sped Up)', 'Someone'), album('BRAT', 'Charli xcx')])).toEqual(['BRAT | Charli xcx']);
  });

  it('drops unlabelled copies of a much-covered album, but not other albums of that title', () => {
    expect(kept('short n sweet', [
      album("Short n' Sweet", 'Sabrina Carpenter', 12),
      album("Short n' Sweet (Piano Version)", 'One-Take Piano', 12),
      album("Short n' Sweet, but lofi", 'Louisette', 12),
      album("Short n' Sweet (432Hz)", 'SHHLAX', 9),
      album("Short n' Sweet", 'SHHLAX', 6),
      album("Short N' Sweet", 'Stupid Me', 12),
      album('Short N Sweet', 'Rozzady', 4),
    ], [album("Short n' Sweet", 'Sabrina Carpenter')])).toEqual(["Short n' Sweet | Sabrina Carpenter", 'Short N Sweet | Rozzady']);
  });

  it('drops cover albums that name the artist instead of an album', () => {
    expect(kept('coldplay', [album('Coldplay - Piano Covers', 'Coldplay Piano Covers')])).toEqual([]);
    expect(kept('piano covers', [album('Piano Covers', 'David Schultz')])).toHaveLength(1);
  });

  it('keeps different albums that share a title', () => {
    const found = [
      album('Lullaby', 'Jewel', 13), album('Lullaby', 'The Piano Guys', 13),
      album('Under Cover', 'Ozzy Osbourne', 13), album('Under Cover', 'Valerie June', 8),
      album('Cover Me', 'Percy Sledge', 20), album('Cover Me (Remixes)', 'Depeche Mode', 11),
      album('The Very Best Of', 'One Band', 20), album('The Very Best Of', 'Another Band', 20),
      album('A Night at the Opera', 'Blind Guardian', 10), album('A Night At The Opera', 'Queen', 12),
      album('Kind of Blue', 'Leon Charles', 5), album('Kind of Blue', 'Miles Davis', 5),
      album('Goldberg Variations', 'One Pianist', 32), album('Goldberg Variations (Guitar Arrangement)', 'A Guitarist', 8),
      album('The Best Of', 'A Band', 12), album('The Best Of Karaoke Kids', 'Karaoke Kids', 18),
      album('Home Before Dark', 'One Singer', 10), album('Home Before Dark', 'Another Singer', 12),
    ];
    expect(kept('x', found)).toHaveLength(found.length);
  });

  it('finds a cover when the search names it', () => {
    // The original does not match this search, so it is not among the results.
    expect(kept('showgirl minnz piano', [album('The Life of a Showgirl: Piano Instrumentals', 'Minnz Piano', 12)])).toHaveLength(1);
  });
});
