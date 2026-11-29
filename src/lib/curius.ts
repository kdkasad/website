import z from "zod";

export const CURIUS_USER_ID = 6974;

export const SavedLinkSchema = z.object({
    id: z.number(),
    link: z.object({
        url: z.url(),
        title: z.string(),
    }),
    isToRead: z.boolean(),
    createdAt: z.coerce.date(),
    notes: z.array(z.object({ text: z.string() })),
});
export type SavedLink = z.output<typeof SavedLinkSchema>;

const ApiResponseSchema = z.tuple([
    z.object({
        result: z.object({
            data: z.object({ bookmarks: z.array(SavedLinkSchema) }),
        }),
    }),
]);

export class APIError extends Error {
    constructor(
        message: string,
        public readonly response: Response,
        public readonly url: string,
    ) {
        super(message);
        this.name = "APIError";
    }
}

export async function getSavedLinks(
    userId: number,
): Promise<{ saved: SavedLink[]; toRead: SavedLink[] }> {
    // Curius currently excludes to-read bookmarks from the "all" filter.
    const saved = await getBookmarks(userId, "all");
    const toRead = await getBookmarks(userId, "toRead");
    return { saved: saved.filter((bookmark) => !bookmark.isToRead), toRead };
}

async function getBookmarks(
    userId: number,
    filter: "all" | "toRead",
): Promise<SavedLink[]> {
    const bookmarks: SavedLink[] = [];
    const limit = 30;
    let page = 0;
    let lastPage: SavedLink[];
    do {
        const params = new URLSearchParams({
            batch: "1",
            input: JSON.stringify({
                "0": { userId: String(userId), limit, page, filter },
            }),
        });
        const response = await apiRequest(
            `/bookmark.listByHandle?${params}`,
            ApiResponseSchema,
        );
        lastPage = response[0].result.data.bookmarks;
        bookmarks.push(...lastPage);
        page += 1;
    } while (lastPage.length === limit);
    return bookmarks;
}

async function apiRequest<T extends z.ZodType>(
    endpoint: string,
    responseSchema: T,
): Promise<z.output<T>> {
    const url = `https://curius.app/trpc${endpoint}`;
    const response = await fetch(url, {
        headers: { Accept: "application/json" },
    });
    if (!response.ok) {
        throw new APIError(
            `Curius API returned non-ok status: ${response.status} ${response.statusText}`,
            response,
            url,
        );
    }
    const data = await response.json();
    return responseSchema.parse(data);
}
