package com.vidora.player;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.os.Bundle;

/**
 * Small (2x1) Home-Screen Music Widget Provider.
 */
public class MusicWidgetSmallProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        MusicWidgetHelper.updateWidgetsForProvider(
            context,
            appWidgetManager,
            appWidgetIds,
            MusicWidgetHelper.WidgetSize.SMALL
        );
    }

    @Override
    public void onAppWidgetOptionsChanged(
        Context context,
        AppWidgetManager appWidgetManager,
        int appWidgetId,
        Bundle newOptions
    ) {
        MusicWidgetHelper.updateWidgetsForProvider(
            context,
            appWidgetManager,
            new int[]{ appWidgetId },
            MusicWidgetHelper.WidgetSize.SMALL
        );
    }
}
