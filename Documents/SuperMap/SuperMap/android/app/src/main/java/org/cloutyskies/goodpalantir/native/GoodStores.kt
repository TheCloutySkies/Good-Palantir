package org.cloutyskies.goodpalantir.native

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

object HomeStore {
    var data by mutableStateOf(HomeData())
}

object ToolsStore {
    var data by mutableStateOf(ToolsData())
}

object HandoverStore {
    var title by mutableStateOf("HANDOVER.MD")
    var text by mutableStateOf("")
    var blocks by mutableStateOf<List<HandoverBlock>>(emptyList())
}

object SearchStore {
    var query by mutableStateOf("")
    var sections by mutableStateOf<List<SearchSection>>(emptyList())
    var records by mutableStateOf<List<SearchRecord>>(emptyList())
    var places by mutableStateOf<List<SearchPlace>>(emptyList())
    var state by mutableStateOf("idle")
}

object MessengerStore {
    var data by mutableStateOf(MessengerData())
}

object AccountStore {
    var data by mutableStateOf(AccountData())
}
