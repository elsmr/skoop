package io.github.elsmr.skoop.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import io.github.elsmr.skoop.net.LibraryRow

// A row of the home: its heading and the cards. The heading grows and brightens
// while the remote is in the row, the way the Android TV home marks the row it is on.
data class Shelf(val title: String, val items: List<LibraryRow>, val resume: Boolean = false)

// Where a focused row's heading comes to rest, measured from the top of the
// page, and the block above each card the vertical scroll has to account for.
// The anchor leaves the row above showing the lower half of its cards; the nav
// has scrolled away by then, so nothing sits over them.
private val Anchor = 124.dp
private val HeadingBlock = 36.dp
private val RowPad = 10.dp
private val ShelfGap = 20.dp

// The scroll a focused card asks for: flush with the left margin, so the cards
// before it slip into the margin and stay a sliver visible; and its row's heading
// at the anchor. Default bring-into-view would only nudge the card just inside
// the edge, and an animateScrollToItem on focus fights it for the same frame.
private fun pin(to: Float) =
  object : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float) = offset - to
  }

// `onScroll` reports how far the top of the content has gone, in px (Int.MAX_VALUE
// once the first row is off the top); the nav rides away on it.
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun Shelves(
  shelves: List<Shelf>,
  modifier: Modifier = Modifier,
  first: FocusRequester? = null,
  onScroll: (Int) -> Unit = {},
  card: @Composable (LibraryRow, Shelf, FocusRequester?) -> Unit,
) {
  val density = LocalDensity.current
  val column = remember { pin(with(density) { (Anchor + HeadingBlock + RowPad).toPx() }) }
  val row = remember { pin(with(density) { PageX.toPx() }) }
  val state = rememberLazyListState()
  LaunchedEffect(state) {
    snapshotFlow { if (state.firstVisibleItemIndex == 0) state.firstVisibleItemScrollOffset else Int.MAX_VALUE }
      .collect(onScroll)
  }
  CompositionLocalProvider(LocalBringIntoViewSpec provides column) {
    LazyColumn(
      state = state,
      contentPadding = PaddingValues(top = Anchor, bottom = 400.dp),
      verticalArrangement = Arrangement.spacedBy(ShelfGap),
      // No restorer here: nested inside the rows' own, it swallows a DOWN from the
      // nav. The rows remember their card; the column lets the nearest row win.
      modifier = modifier.fillMaxSize().focusGroup(),
    ) {
      shelves.forEachIndexed { i, s -> item(key = s.title) { ShelfRow(s, row, first.takeIf { i == 0 }, card) } }
    }
  }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ShelfRow(
  s: Shelf,
  spec: BringIntoViewSpec,
  first: FocusRequester?,
  card: @Composable (LibraryRow, Shelf, FocusRequester?) -> Unit,
) {
  var active by remember { mutableStateOf(false) }
  // A row's focused card always sits at the left margin, so UP and DOWN land on
  // it by geometry alone; no focusRestorer, which swallowed a DOWN from the nav.
  // `first` follows the card the row is on, for the nav's own DOWN.
  var at by remember { mutableIntStateOf(0) }
  val grow by animateFloatAsState(if (active) 1.2f else 1f, label = "heading")
  val tone by animateColorAsState(if (active) Palette.foreground else Palette.mutedForeground, label = "tone")
  Column(Modifier.onFocusChanged { active = it.hasFocus }) {
    Text(
      s.title,
      style = MaterialTheme.typography.titleLarge,
      color = tone,
      modifier =
        Modifier.padding(start = PageX).height(HeadingBlock - 8.dp).graphicsLayer {
          scaleX = grow
          scaleY = grow
          transformOrigin = TransformOrigin(0f, 0.5f)
        },
    )
    Spacer(Modifier.height(8.dp))
    CompositionLocalProvider(LocalBringIntoViewSpec provides spec) {
      LazyRow(
        // The vertical padding is room for the focused card's growth and ring, which the
        // row clips otherwise; the end padding lets the last card come to the margin too.
        contentPadding =
          PaddingValues(
            start = PageX,
            end = LocalConfiguration.current.screenWidthDp.dp - PageX - CardWidth,
            top = RowPad,
            bottom = RowPad,
          ),
        horizontalArrangement = Arrangement.spacedBy(CardGap),
        modifier = Modifier.fillMaxWidth(),
      ) {
        val keep = at.coerceIn(0, s.items.lastIndex)
        items(s.items.size, key = { s.items[it].imdbId }) { i ->
          Box(Modifier.onFocusChanged { if (it.hasFocus) at = i }) { card(s.items[i], s, first.takeIf { i == keep }) }
        }
      }
    }
  }
}
