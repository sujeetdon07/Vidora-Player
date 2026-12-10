package com.vidora.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * Phase 6: JVM Unit Tests for Home-Screen Widgets & Android Auto Library/Search logic.
 */
public class Phase6WidgetAndAutoTest {

    private MusicLibraryBrowserHelper.LibraryTrack makeTrack(
        String id,
        String title,
        String artist,
        String album,
        String genre
    ) {
        return new MusicLibraryBrowserHelper.LibraryTrack(
            id,
            title,
            artist,
            album,
            10L,
            genre,
            210_000L,
            4_200_000L,
            "audio/mpeg",
            "content://media/external/audio/media/" + id,
            "/storage/emulated/0/Music/" + title + ".mp3",
            "Music",
            "/storage/emulated/0/Music",
            1700000000000L,
            ""
        );
    }

    @Test
    public void widgetIdleStateAndSubtitlesRenderSensibly() {
        MusicWidgetHelper.WidgetSnapshot idle = MusicWidgetHelper.WidgetSnapshot.idle();
        assertFalse(idle.hasTrack);
        assertFalse(idle.isPlaying);
        assertEquals("VidoVista Music", idle.title);
        assertEquals("", idle.artworkPath);

        MusicWidgetHelper.WidgetSnapshot playing = new MusicWidgetHelper.WidgetSnapshot(
            true,
            true,
            "42",
            "Midnight City",
            "M83",
            "Hurry Up, We're Dreaming",
            "",
            1,
            12,
            true,
            2
        );
        assertEquals("M83", MusicWidgetHelper.buildSubtitle(playing, MusicWidgetHelper.WidgetSize.SMALL));
        assertEquals("M83", MusicWidgetHelper.buildSubtitle(playing, MusicWidgetHelper.WidgetSize.MEDIUM));
        assertEquals(
            "M83 · Hurry Up, We're Dreaming",
            MusicWidgetHelper.buildSubtitle(playing, MusicWidgetHelper.WidgetSize.LARGE)
        );

        // Missing artist / album should never crash or expose null
        MusicWidgetHelper.WidgetSnapshot missingMeta = new MusicWidgetHelper.WidgetSnapshot(
            true,
            false,
            "99",
            "Untitled",
            "",
            "",
            "",
            0,
            1,
            false,
            0
        );
        assertEquals("Unknown Artist", MusicWidgetHelper.buildSubtitle(missingMeta, MusicWidgetHelper.WidgetSize.LARGE));
    }

    @Test
    public void widgetActionConstantsAreUniqueAndPrefixed() {
        assertTrue(MusicWidgetHelper.ACTION_WIDGET_PLAY_PAUSE.startsWith("com.vidora.player.action.WIDGET_"));
        assertTrue(MusicWidgetHelper.ACTION_WIDGET_PREV.startsWith("com.vidora.player.action.WIDGET_"));
        assertTrue(MusicWidgetHelper.ACTION_WIDGET_NEXT.startsWith("com.vidora.player.action.WIDGET_"));
        assertTrue(MusicWidgetHelper.ACTION_WIDGET_SHUFFLE.startsWith("com.vidora.player.action.WIDGET_"));
        assertTrue(MusicWidgetHelper.ACTION_WIDGET_REPEAT.startsWith("com.vidora.player.action.WIDGET_"));
    }

    @Test
    public void mediaIdRoundTripAndPaginationWorkSafely() {
        String encoded = MusicLibraryBrowserHelper.encodeTrackMediaId("album:nightfall", "505");
        assertEquals("album:nightfall", MusicLibraryBrowserHelper.extractContextId(encoded));
        assertEquals("505", MusicLibraryBrowserHelper.extractRawTrackId(encoded));

        // Direct ID fallback stays intact
        assertEquals("999", MusicLibraryBrowserHelper.extractRawTrackId("999"));
        assertEquals(MusicLibraryBrowserHelper.NODE_SONGS, MusicLibraryBrowserHelper.extractContextId("999"));

        // Safe pagination bounds
        List<String> emptySource = Collections.emptyList();
        assertTrue(MusicLibraryBrowserHelper.paginate(Collections.emptyList(), 0, 50).isEmpty());
        assertNotNull(emptySource);
    }

    @Test
    public void searchTracksPrioritizesExactMatchesAndRejectsUnavailableQueries() {
        List<MusicLibraryBrowserHelper.LibraryTrack> lib = Arrays.asList(
            makeTrack("1", "Starlight Echo", "Nova", "Cosmos", "Electronic"),
            makeTrack("2", "Starlight", "Orion", "Dawn", "Pop"),
            makeTrack("3", "Sunset Drive", "Starlight Band", "Highway", "Rock")
        );

        // Exact title match comes first
        List<MusicLibraryBrowserHelper.LibraryTrack> hits = MusicLibraryBrowserHelper.searchTracks(lib, "starlight");
        assertEquals(3, hits.size());
        assertEquals("2", hits.get(0).id);

        // Unavailable query returns strictly empty list (never fabricates matches)
        List<MusicLibraryBrowserHelper.LibraryTrack> noHits = MusicLibraryBrowserHelper.searchTracks(lib, "NonExistentTrackXYZ");
        assertTrue(noHits.isEmpty());

        // Empty library returns empty list safely
        assertTrue(MusicLibraryBrowserHelper.searchTracks(Collections.emptyList(), "Starlight").isEmpty());
    }
}
