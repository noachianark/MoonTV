import {
  buildCategoryQuery,
  buildTagQuery,
  getTmdbCategories,
  mapTmdbItem,
  TmdbNotConfiguredError,
} from '../tmdb.server';

describe('mapTmdbItem', () => {
  it('maps a movie to the recommendation card shape', () => {
    expect(
      mapTmdbItem(
        {
          id: 27205,
          title: '盗梦空间',
          poster_path: '/poster.jpg',
          vote_average: 8.36,
          release_date: '2010-07-15',
        },
        'movie'
      )
    ).toEqual({
      id: '27205',
      title: '盗梦空间',
      poster: 'https://image.tmdb.org/t/p/w500/poster.jpg',
      rate: '8.4',
      year: '2010',
      media_type: 'movie',
    });
  });

  it('drops items without a poster', () => {
    expect(
      mapTmdbItem({ id: 1, name: '无海报剧', poster_path: null }, 'tv')
    ).toBeNull();
  });
});

describe('buildCategoryQuery', () => {
  it('uses trending for hot movies without a language filter', () => {
    expect(buildCategoryQuery('movie', '热门', '全部').path).toBe(
      '/trending/movie/week'
    );
  });

  it('filters hot movies by original language', () => {
    const query = buildCategoryQuery('movie', '热门', '华语');
    expect(query.path).toBe('/discover/movie');
    expect(query.params.with_original_language).toBe('zh');
  });

  it('maps variety shows to reality/talk genres', () => {
    const query = buildCategoryQuery('tv', 'show', 'show_domestic');
    expect(query.params.with_genres).toBe('10764|10767');
    expect(query.params.with_original_language).toBe('zh');
  });

  it('maps animation tv to genre 16', () => {
    expect(
      buildCategoryQuery('tv', 'tv', 'tv_animation').params.with_genres
    ).toBe('16');
  });
});

describe('buildTagQuery', () => {
  it('maps top250 to high rated movies', () => {
    const query = buildTagQuery('movie', 'top250');
    expect(query.path).toBe('/discover/movie');
    expect(query.params.sort_by).toBe('vote_average.desc');
  });

  it('maps a genre tag to discover', () => {
    expect(buildTagQuery('movie', '科幻').params.with_genres).toBe('878');
  });

  it('falls back to keyword search for unknown tags', () => {
    const query = buildTagQuery('tv', '某个自定义分类');
    expect(query.path).toBe('/search/tv');
    expect(query.params.query).toBe('某个自定义分类');
  });
});

describe('getTmdbCategories', () => {
  const originalEnv = process.env;

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  it('throws a clear error when no token is configured', async () => {
    process.env = { ...originalEnv };
    delete process.env.TMDB_API_TOKEN;
    delete process.env.OKI_TMDB_API_TOKEN;
    delete process.env.TMDB_API_KEY;

    await expect(
      getTmdbCategories({ kind: 'movie', category: '热门', type: '全部' })
    ).rejects.toBeInstanceOf(TmdbNotConfiguredError);
  });

  it('slices across TMDB pages to honor pageStart/pageLimit', async () => {
    process.env = { ...originalEnv, TMDB_API_TOKEN: 'test-token' };
    const makePage = (page: number) => ({
      page,
      total_pages: 5,
      results: Array.from({ length: 20 }, (_, i) => {
        const id = (page - 1) * 20 + i + 1;
        return {
          id,
          title: `片${id}`,
          poster_path: `/p${id}.jpg`,
          vote_average: 7,
          release_date: '2024-01-01',
        };
      }),
    });
    const fetchMock = jest.fn(async (url: string) => {
      const page = Number(new URL(url).searchParams.get('page'));
      return {
        ok: true,
        json: async () => makePage(page),
      } as Response;
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await getTmdbCategories({
      kind: 'movie',
      category: '热门',
      type: '全部',
      pageLimit: 25,
      pageStart: 25,
    });

    expect(result.list).toHaveLength(25);
    expect(result.list[0].id).toBe('26');
    expect(result.list[24].id).toBe('50');
    // token 只走 Authorization 头，不进 URL
    const firstUrl = fetchMock.mock.calls[0][0] as string;
    expect(firstUrl).not.toContain('test-token');
    expect(firstUrl).toContain('language=zh-CN');
  });
});
